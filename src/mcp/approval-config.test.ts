import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { connectInMemory, fails, ok, okText } from "../../tests/helpers/mcp-client.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { applyChanges } from "../services/proposals.ts";
import { updateRulebook } from "../services/rulebook.ts";
import { updateField } from "../services/fields.ts";
import { UserError } from "../services/errors.ts";
import { addStage, updateStage } from "../services/stages.ts";
import { updateView } from "../services/views.ts";
import { updateCampaignDraft } from "../campaigns/drafts.ts";
import { setClientRate, updateWorkType } from "../services/work-types.ts";
import { WORK_TYPES_SQL } from "../../tests/helpers/time-seed.ts";
import { undoChange } from "../services/undo.ts";
import { DEFAULT_TZ } from "../time.ts";
import { createMcpServer } from "./server.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const ORIGIN = "https://pipeline.example.com";

async function setup() {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  const c = await connectInMemory(createMcpServer({ db, now: () => NOW, origin: ORIGIN }));
  const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>("n")) ?? -1;
  const text = async (name: string) => db.prepare("SELECT markdown FROM rulebook WHERE name = ?").bind(name).first<string>("markdown");
  return { db, c, count, text };
}

const owner = (db: Awaited<ReturnType<typeof setup>>["db"]) => ({ db, now: NOW, actor: "owner" as const, tool: "apply_changes" });

async function voiceWithNewLastLine(c: Awaited<ReturnType<typeof setup>>["c"]): Promise<{ old: string; next: string }> {
  const docs = (await ok(c, "get_rulebook", { name: "voice" })).data as { documents: { markdown: string }[] };
  const old = docs.documents[0]?.markdown ?? "";
  return { old, next: `${old}\nAlways sound warm.` };
}

test("in chat update_rulebook writes at once, and a list may not hold it", async () => {
  const { c, text } = await setup();
  const { old, next } = await voiceWithNewLastLine(c);
  const done = await ok(c, "update_rulebook", { name: "voice", markdown: next });
  assert.match(done.headline, /^Updated rulebook document "voice"/);
  assert.equal(await text("voice"), next);
  assert.notEqual(old, next);
  assert.match(await fails(c, "propose_changes", { actions: [{ action: "update_rulebook", name: "voice", markdown: "x" }] }), /writes at once while the owner approves in chat/);
});

test("on the board only update_rulebook proposes in plain words and writes nothing", async () => {
  const { db, c, count, text } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const { old, next } = await voiceWithNewLastLine(c);
  const audits = await count("audit_log");
  const answer = await okText(c, "update_rulebook", { name: "voice", markdown: next });
  assert.match(answer.headline, /Approve on the board: .*\/pending\./);
  assert.match(answer.headline, /Update\n- Rulebook "voice"/);
  // toolText folds each line's runs of spaces into one; the stored list the board shows keeps the indent.
  assert.match(answer.headline, /\n - line \d+, adds: Always sound warm\./);
  assert.equal(await text("voice"), old);
  assert.equal(await count("audit_log"), audits);

  const added = await okText(c, "update_rulebook", { name: "pricing", markdown: "Quote in whole dollars." });
  assert.match(added.headline, /Add\n- Rulebook "pricing": text /);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM rulebook WHERE name = 'pricing'").first<number>("n"), 0);

  assert.match(
    await fails(c, "propose_changes", { actions: [{ action: "update_rulebook", name: "voice", markdown: next }, { action: "add_task", title: "Review the voice" }] }),
    /goes in a list of its own/,
  );
});

test("the AI can't apply it; the owner's Approve writes one change, and Undo restores the old text", async () => {
  const { db, c, count, text } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const { old, next } = await voiceWithNewLastLine(c);
  const id = ((await okText(c, "update_rulebook", { name: "voice", markdown: next })).data as { proposal: string }).proposal;
  const audits = await count("audit_log");
  assert.match(await fails(c, "apply_changes", { proposal: id }), /\/pending/);
  assert.equal(await text("voice"), old);
  assert.equal(await count("audit_log"), audits);

  await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  assert.equal(await text("voice"), next);
  assert.equal(await count("audit_log"), audits + 1);
  const row = await db.prepare("SELECT id, tool, actor FROM audit_log ORDER BY rowid DESC LIMIT 1").first<{ id: string; tool: string; actor: string }>();
  assert.equal(row?.tool, "apply_changes");
  assert.equal(row?.actor, "owner");

  await undoChange({ db, now: NOW, actor: "owner", tool: "undo_change" }, row?.id ?? "");
  assert.equal(await text("voice"), old);
});

test("a document changed since the list was made refuses the apply and leaves the owner's text", async () => {
  const { db, c, text } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const { next } = await voiceWithNewLastLine(c);
  const id = ((await okText(c, "update_rulebook", { name: "voice", markdown: next })).data as { proposal: string }).proposal;
  await updateRulebook({ db, now: NOW, actor: "owner", tool: "update_rulebook" }, "voice", "The owner's own voice.");
  await assert.rejects(applyChanges(owner(db), id, { extraOwnerEmails: [] }), /changed since this list was made/);
  assert.equal(await text("voice"), "The owner's own voice.");
});

test("a second apply of the same proposal writes nothing", async () => {
  const { db, c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const { next } = await voiceWithNewLastLine(c);
  const id = ((await okText(c, "update_rulebook", { name: "voice", markdown: next })).data as { proposal: string }).proposal;
  await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  const audits = await count("audit_log");
  const again = await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  assert.match(again.summary, /already applied/);
  assert.equal(again.applied, 0);
  assert.equal(await count("audit_log"), audits);
});

test("with approval back in chat update_rulebook writes at once again", async () => {
  const { db, c, text } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  await db.prepare("UPDATE settings SET ai_approval = 'chat'").run();
  const { next } = await voiceWithNewLastLine(c);
  const done = await ok(c, "update_rulebook", { name: "voice", markdown: next });
  assert.match(done.headline, /^Updated rulebook document "voice"/);
  assert.equal(await text("voice"), next);
});

const stageKeys = async (db: Awaited<ReturnType<typeof setup>>["db"]) =>
  (await db.prepare("SELECT key, position FROM stages WHERE archived = 0 ORDER BY position").all<{ key: string; position: number }>()).results.map((row) => `${row.position}:${row.key}`);

test("in chat add_stage writes at once as it always did", async () => {
  const { db, c } = await setup();
  const done = await ok(c, "add_stage", { label: "Demo booked", after: "Call done" });
  assert.match(done.headline, /^Added stage Demo booked \(key demo_booked\) after Call done \(change chg_/);
  assert.equal((done.data as { key: string }).key, "demo_booked");
  assert.ok((await stageKeys(db)).includes("5:demo_booked"));
});

test("on the board only add_stage proposes; the owner's Approve writes one change with the shown places, and Undo removes it", async () => {
  const { db, c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const before = await stageKeys(db);
  const audits = await count("audit_log");
  const answer = await okText(c, "add_stage", { label: "Demo booked", after: "Call done" });
  assert.match(answer.headline, /Approve on the board: .*\/pending\./);
  assert.match(answer.headline, /Add\n- Stage "Demo booked": kind open; order New inquiry, Replied, Call booked, Call done, Proposal sent, Won, Lost, Not now -> New inquiry, Replied, Call booked, Call done, Demo booked, Proposal sent, Won, Lost, Not now/);
  assert.deepEqual(await stageKeys(db), before);
  assert.equal(await count("audit_log"), audits);
  const id = (answer.data as { proposal: string }).proposal;
  assert.match(await fails(c, "apply_changes", { proposal: id }), /\/pending/);

  await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  assert.deepEqual(await stageKeys(db), ["1:new_inquiry", "2:replied", "3:call_booked", "4:call_done", "5:demo_booked", "6:proposal_sent", "7:won", "8:lost", "9:not_now"]);
  assert.equal(await count("audit_log"), audits + 1);
  const row = await db.prepare("SELECT id, tool, actor FROM audit_log ORDER BY rowid DESC LIMIT 1").first<{ id: string; tool: string; actor: string }>();
  assert.equal(row?.tool, "apply_changes");
  assert.equal(row?.actor, "owner");

  await undoChange({ db, now: NOW, actor: "owner", tool: "undo_change" }, row?.id ?? "");
  assert.deepEqual(await stageKeys(db), before);
});

test("a stage changed since the list was made refuses the apply", async () => {
  const { db, c } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const id = ((await okText(c, "add_stage", { label: "Demo booked", after: "Call done" })).data as { proposal: string }).proposal;
  await updateStage({ db, now: NOW, actor: "owner", tool: "update_stage" }, "proposal_sent", { label: "Quote sent" });
  await assert.rejects(applyChanges(owner(db), id, { extraOwnerEmails: [] }), /changed since this list was made/);
  assert.ok(!(await stageKeys(db)).some((key) => key.endsWith("demo_booked")));
});

test("on the board only update_project_status proposes and the owner's Approve writes it; in chat it writes at once", async () => {
  const { db, c, count } = await setup();
  db.exec("UPDATE settings SET projects = 1");
  const chat = await ok(c, "update_project_status", { key: "on_hold", label: "Paused" });
  assert.match(chat.headline, /^Renamed project status "On hold" to "Paused"/);
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "update_project_status", { key: "done", position: 1 });
  assert.match(answer.headline, /Update\n- Project status "Done": order Active, Paused, Done -> Done, Active, Paused/);
  assert.equal(await count("audit_log"), audits);
  await applyChanges(owner(db), (answer.data as { proposal: string }).proposal, { extraOwnerEmails: [] });
  const order = (await db.prepare("SELECT key FROM project_statuses WHERE archived = 0 ORDER BY position").all<{ key: string }>()).results.map((row) => row.key);
  assert.deepEqual(order, ["done", "active", "on_hold"]);
  assert.equal(await count("audit_log"), audits + 1);
});

const fieldLabels = async (db: Awaited<ReturnType<typeof setup>>["db"]) =>
  (await db.prepare("SELECT label FROM field_defs ORDER BY created_at, id").all<{ label: string }>()).results.map((row) => row.label);

test("in chat add_field writes at once as it always did", async () => {
  const { db, c } = await setup();
  const done = await ok(c, "add_field", { entity: "deal", label: "Budget", type: "choice", choices: ["Small", "Large"] });
  assert.match(done.headline, /^Added deal field Budget \(key budget, choice: Small, Large\) \(change chg_/);
  assert.deepEqual(await fieldLabels(db), ["Budget"]);
});

test("on the board only add_field proposes; the owner's Approve writes it and Undo removes it", async () => {
  const { db, c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "add_field", { entity: "deal", label: "Budget", type: "choice", choices: ["Small", "Medium", "Large"] });
  assert.match(answer.headline, /Approve on the board: .*\/pending\./);
  assert.match(answer.headline, /Add\n- Field "Budget" on deals: type choice; choices "Small", "Medium", "Large"/);
  assert.deepEqual(await fieldLabels(db), []);
  assert.equal(await count("audit_log"), audits);

  await applyChanges(owner(db), (answer.data as { proposal: string }).proposal, { extraOwnerEmails: [] });
  assert.deepEqual(await fieldLabels(db), ["Budget"]);
  assert.equal(await count("audit_log"), audits + 1);
  const row = await db.prepare("SELECT id FROM audit_log ORDER BY rowid DESC LIMIT 1").first<{ id: string }>();
  await undoChange({ db, now: NOW, actor: "owner", tool: "undo_change" }, row?.id ?? "");
  assert.deepEqual(await fieldLabels(db), []);
});

test("a field renamed since the list was made refuses the apply", async () => {
  const { db, c } = await setup();
  const added = await ok(c, "add_field", { entity: "deal", label: "Budget", type: "text" });
  const fieldId = (added.data as { fieldId: string }).fieldId;
  await ok(c, "update_settings", { approveIn: "board" });
  const answer = await okText(c, "update_field", { field: fieldId, archived: true });
  await updateField({ db, now: NOW, actor: "owner", tool: "update_field" }, fieldId, { label: "Spend" });
  await assert.rejects(applyChanges(owner(db), (answer.data as { proposal: string }).proposal, { extraOwnerEmails: [] }), /changed since this list was made/);
  assert.deepEqual(await fieldLabels(db), ["Spend"]);
});

test("on the board only update_person_status proposes and the owner's Approve writes it", async () => {
  const { db, c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "update_person_status", { status: "partner", label: "Allies" });
  assert.match(answer.headline, /Update\n- Person status "Partner": label "Partner" -> "Allies"/);
  assert.equal(await db.prepare("SELECT label FROM person_statuses WHERE key = 'partner'").first<string>("label"), "Partner");
  assert.equal(await count("audit_log"), audits);
  await applyChanges(owner(db), (answer.data as { proposal: string }).proposal, { extraOwnerEmails: [] });
  assert.equal(await db.prepare("SELECT label FROM person_statuses WHERE key = 'partner'").first<string>("label"), "Allies");
  assert.equal(await count("audit_log"), audits + 1);
});

test("on the board only add_sub_status and update_sub_status propose", async () => {
  const { c } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  assert.match((await okText(c, "add_sub_status", { status: "partner", label: "Wholesale" })).headline, /Add\n- Sub-status "Wholesale" of "Partner"/);
  assert.match((await okText(c, "update_sub_status", { status: "lead", subStatus: "bad", label: "Spam" })).headline, /Update\n- Sub-status "Bad lead" of "Lead": label "Bad lead" -> "Spam"/);
});

test("in chat every other configuration tool writes at once as it always did", async () => {
  const { db, c } = await setup();
  db.exec("UPDATE settings SET projects = 1");
  const added = await ok(c, "add_field", { entity: "deal", label: "Budget", type: "text" });
  const calls: [string, Record<string, unknown>, RegExp][] = [
    ["update_stage", { stage: "call_done", label: "Call finished" }, /^Renamed stage Call done to Call finished/],
    ["add_stage", { label: "Spare" }, /^Added stage Spare/],
    ["archive_stage", { stage: "spare" }, /^Archived stage Spare/],
    ["add_project_status", { label: "Waiting on client" }, /^Added project status "Waiting on client"/],
    ["archive_project_status", { key: "waiting_on_client" }, /^Archived project status Waiting on client/],
    ["update_person_status", { status: "partner", label: "Allies" }, /^Renamed person status Partner to Allies/],
    ["add_sub_status", { status: "partner", label: "Wholesale" }, /^Added sub-status Wholesale \(key wholesale\) to Allies/],
    ["update_sub_status", { status: "lead", subStatus: "bad", label: "Spam" }, /^Renamed sub-status Bad lead of Lead to Spam/],
    ["update_field", { field: (added.data as { fieldId: string }).fieldId, label: "Spend" }, /^Updated deal field Budget: /],
    ["add_view", { name: "Partners", module: "people" }, /^Added people view Partners \(vw_/],
  ];
  for (const [tool, args, headline] of calls) {
    const done = await ok(c, tool, args);
    assert.match(done.headline, headline, tool);
    assert.match(String((done.data as { changeId?: string }).changeId), /^chg_/, tool);
  }
  const updated = await ok(c, "update_view", { view: "Partners", name: "Best partners" });
  assert.match(updated.headline, /^Updated view Partners: name to Best partners/);
  assert.match(String((updated.data as { changeId?: string }).changeId), /^chg_/);
  const archived = await ok(c, "archive_view", { view: "Best partners" });
  assert.match(archived.headline, /^Archived view Best partners/);
  assert.match(String((archived.data as { changeId?: string }).changeId), /^chg_/);
});

const viewNames = async (db: Awaited<ReturnType<typeof setup>>["db"]) =>
  (await db.prepare("SELECT name FROM views WHERE archived = 0 ORDER BY module, position").all<{ name: string }>()).results.map((row) => row.name);

test("on the board only add_view proposes; the owner's Approve writes it, Undo removes it", async () => {
  const { db, c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "add_view", { name: "Partners", module: "people", filters: { personStatus: "partner" }, layout: "table" });
  assert.match(answer.headline, /Approve on the board: .*\/pending\./);
  assert.match(answer.headline, /Add\n- View "Partners" \(people\): filters person status Partner; sort by name, A to Z; layout table; columns /);
  assert.deepEqual(await viewNames(db), []);
  assert.equal(await count("audit_log"), audits);
  const id = (answer.data as { proposal: string }).proposal;
  assert.match(await fails(c, "apply_changes", { proposal: id }), /\/pending/);

  await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  assert.deepEqual(await viewNames(db), ["Partners"]);
  assert.equal(await count("audit_log"), audits + 1);
  const row = await db.prepare("SELECT id, tool, actor FROM audit_log ORDER BY rowid DESC LIMIT 1").first<{ id: string; tool: string; actor: string }>();
  assert.equal(row?.tool, "apply_changes");
  assert.equal(row?.actor, "owner");
  await undoChange({ db, now: NOW, actor: "owner", tool: "undo_change" }, row?.id ?? "");
  assert.deepEqual(await viewNames(db), []);
});

test("on the board only update_view and archive_view propose, and a view renamed since refuses the apply", async () => {
  const { db, c } = await setup();
  const added = await ok(c, "add_view", { name: "Partners", module: "people" });
  const viewId = (added.data as { viewId: string }).viewId;
  await ok(c, "update_settings", { approveIn: "board" });
  const rename = await okText(c, "update_view", { view: viewId, name: "Allies" });
  assert.match(rename.headline, /Update\n- View "Partners" \(people\): name "Partners" -> "Allies"/);
  const archive = await okText(c, "archive_view", { view: viewId });
  assert.match(archive.headline, /Update\n- View "Partners" \(people\): archive; order Partners -> \(none\)/);
  assert.deepEqual(await viewNames(db), ["Partners"]);
  await updateView({ db, now: NOW, actor: "owner", tool: "update_view" }, viewId, { name: "Friends" });
  await assert.rejects(applyChanges(owner(db), (rename.data as { proposal: string }).proposal, { extraOwnerEmails: [] }), /changed since this list was made/);
  await assert.rejects(applyChanges(owner(db), (archive.data as { proposal: string }).proposal, { extraOwnerEmails: [] }), /changed since this list was made/);
  assert.deepEqual(await viewNames(db), ["Friends"]);
});

test("a projects view is refused before it is proposed while projects are off", async () => {
  const { c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const proposals = await count("proposals");
  assert.match(await fails(c, "add_view", { name: "Running", module: "projects" }), /projects/i);
  assert.equal(await count("proposals"), proposals);
});

test("a stage added by the owner after the list was made refuses the apply, and only one such stage exists", async () => {
  const { db, c } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const id = ((await okText(c, "add_stage", { label: "Demo booked" })).data as { proposal: string }).proposal;
  await addStage({ db, now: NOW, actor: "owner", tool: "add_stage" }, { label: "Demo booked" });
  await assert.rejects(applyChanges(owner(db), id, { extraOwnerEmails: [] }), UserError);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM stages WHERE label = 'Demo booked'").first<number>("n"), 1);
});

async function setupTime() {
  const made = await setup();
  made.db.exec(`UPDATE settings SET time_tracking = 1; ${WORK_TYPES_SQL}`);
  return made;
}

type TimeDb = Awaited<ReturnType<typeof setup>>["db"];

const typeNames = async (db: TimeDb) => (await db.prepare("SELECT name FROM work_types WHERE archived = 0 ORDER BY position").all<{ name: string }>()).results.map((row) => row.name);

const patRate = async (db: TimeDb) =>
  db.prepare("SELECT hourly_rate FROM client_rates WHERE contact_id = 'ct_seed01' AND work_type_id = 'wt_design' AND archived = 0").first<number>("hourly_rate");

test("in chat the work type and client rate tools write at once as they always did", async () => {
  const { db, c } = await setupTime();
  const added = await ok(c, "add_work_type", { name: "Drawings", hourlyRate: 110 });
  assert.match(added.headline, /^Added work type Drawings at \$110\.00\/h, billable by default \(change chg_/);
  assert.match(String((added.data as { workTypeId?: string }).workTypeId), /^wt_/);
  assert.match(String((added.data as { changeId?: string }).changeId), /^chg_/);
  const updated = await ok(c, "update_work_type", { workType: "Drawings", hourlyRate: 120 });
  assert.match(updated.headline, /^Updated work type Drawings: hourly rate \$110\.00\/h -> \$120\.00\/h \(change chg_/);
  assert.equal((updated.data as { workTypeId?: string }).workTypeId, (added.data as { workTypeId?: string }).workTypeId);
  const rate = await ok(c, "set_client_rate", { workType: "Design", contact: "ct_seed01", hourlyRate: 80 });
  assert.match(rate.headline, /^Set Pat Example's Design rate to \$80\.00\/h \(the default is \$95\.00\/h\) \(change chg_/);
  assert.deepEqual(Object.keys(rate.data as object), ["changeId"]);
  assert.equal(await patRate(db), 80);
});

test("on the board only add_work_type proposes; the owner's Approve writes one change and Undo removes it", async () => {
  const { db, c, count } = await setupTime();
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "add_work_type", { name: "Drawings", hourlyRate: 110 });
  assert.match(answer.headline, /Approve on the board: .*\/pending\./);
  assert.match(answer.headline, /Add\n- Work type "Drawings": rate \$110\.00\/h; billable by default/);
  assert.deepEqual(await typeNames(db), ["Design", "Admin"]);
  assert.equal(await count("audit_log"), audits);
  const id = (answer.data as { proposal: string }).proposal;
  assert.match(await fails(c, "apply_changes", { proposal: id }), /\/pending/);

  await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  assert.deepEqual(await typeNames(db), ["Design", "Admin", "Drawings"]);
  assert.equal(await count("audit_log"), audits + 1);
  const row = await db.prepare("SELECT id, tool, actor FROM audit_log ORDER BY rowid DESC LIMIT 1").first<{ id: string; tool: string; actor: string }>();
  assert.equal(row?.tool, "apply_changes");
  assert.equal(row?.actor, "owner");
  await undoChange({ db, now: NOW, actor: "owner", tool: "undo_change" }, row?.id ?? "");
  assert.deepEqual(await typeNames(db), ["Design", "Admin"]);
});

test("on the board only update_work_type proposes, and a work type renamed since refuses the apply", async () => {
  const { db, c, count } = await setupTime();
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "update_work_type", { workType: "wt_design", hourlyRate: 110 });
  assert.match(answer.headline, /Update\n- Work type "Design": rate \$95\.00\/h -> \$110\.00\/h/);
  assert.equal(await db.prepare("SELECT hourly_rate FROM work_types WHERE id = 'wt_design'").first<number>("hourly_rate"), 95);
  assert.equal(await count("audit_log"), audits);
  const id = (answer.data as { proposal: string }).proposal;
  await updateWorkType({ db, now: NOW, actor: "owner", tool: "update_work_type" }, "wt_design", { name: "Layout" });
  await assert.rejects(applyChanges(owner(db), id, { extraOwnerEmails: [] }), /changed since this list was made/);
  assert.equal(await db.prepare("SELECT hourly_rate FROM work_types WHERE id = 'wt_design'").first<number>("hourly_rate"), 95);

  const fresh = await okText(c, "update_work_type", { workType: "wt_design", hourlyRate: 110 });
  await applyChanges(owner(db), (fresh.data as { proposal: string }).proposal, { extraOwnerEmails: [] });
  assert.equal(await db.prepare("SELECT hourly_rate FROM work_types WHERE id = 'wt_design'").first<number>("hourly_rate"), 110);
});

test("on the board only set_client_rate proposes; the owner's Approve writes it and Undo clears it", async () => {
  const { db, c, count } = await setupTime();
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "set_client_rate", { workType: "Design", contact: "ct_seed01", hourlyRate: 80 });
  assert.match(answer.headline, /Add\n- Client rate for "Pat Example" \(ct_seed01\), work type "Design": set \$80\.00\/h \(the work type's rate is \$95\.00\/h\)/);
  assert.equal(await patRate(db), null);
  assert.equal(await count("audit_log"), audits);
  await applyChanges(owner(db), (answer.data as { proposal: string }).proposal, { extraOwnerEmails: [] });
  assert.equal(await patRate(db), 80);
  assert.equal(await count("audit_log"), audits + 1);
  const row = await db.prepare("SELECT id FROM audit_log ORDER BY rowid DESC LIMIT 1").first<{ id: string }>();
  await undoChange({ db, now: NOW, actor: "owner", tool: "undo_change" }, row?.id ?? "");
  assert.equal(await patRate(db), null);
});

test("with time tracking off the work type tools refuse before anything is proposed", async () => {
  const { c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const proposals = await count("proposals");
  assert.match(await fails(c, "add_work_type", { name: "Drawings" }), /time tracking is off/i);
  assert.match(await fails(c, "set_client_rate", { workType: "Design", contact: "ct_seed01", hourlyRate: 80 }), /time tracking is off/i);
  assert.match(await fails(c, "update_work_type", { workType: "Design", hourlyRate: 100 }), /time tracking is off/i);
  assert.equal(await count("proposals"), proposals);
});

test("a client rate set by the owner after the list was made refuses the apply, and one live rate exists", async () => {
  const { db, c } = await setupTime();
  await ok(c, "update_settings", { approveIn: "board" });
  const answer = await okText(c, "set_client_rate", { workType: "Design", contact: "ct_seed01", hourlyRate: 80 });
  await setClientRate({ db, now: NOW, actor: "owner", tool: "set_client_rate" }, { workType: "Design", contact: "ct_seed01", hourlyRate: 70 });
  await assert.rejects(applyChanges(owner(db), (answer.data as { proposal: string }).proposal, { extraOwnerEmails: [] }), /changed since this list was made/);
  assert.equal(await patRate(db), 70);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM client_rates WHERE contact_id = 'ct_seed01' AND work_type_id = 'wt_design' AND archived = 0").first<number>("n"), 1);
});

const campaignRows = async (db: TimeDb) =>
  (await db.prepare("SELECT c.name, s.subject FROM campaigns c JOIN campaign_steps s ON s.campaign_id = c.id ORDER BY c.created_at, c.id").all<{ name: string; subject: string }>()).results;

const DRAFT_ARGS = { name: "Open house", recipients: { kind: "status", status: "partner" }, subject: "Come by", body: "See you there." };

test("in chat the campaign draft tools write at once and answer with the review link", async () => {
  const { db, c } = await setup();
  db.exec("UPDATE settings SET campaigns = 1");
  const added = await ok(c, "add_campaign_draft", DRAFT_ARGS);
  const data = added.data as { changeId: string; campaignId: string; review_url: string };
  assert.match(added.headline, /^Added campaign draft cp_\w+ \(change chg_/);
  assert.equal(data.review_url, `${ORIGIN}/campaigns/${data.campaignId}`);
  const changed = await ok(c, "update_campaign_draft", { id: data.campaignId, subject: "Drop in" });
  assert.match(changed.headline, /^Changed campaign draft cp_\w+: subject \(change chg_/);
  assert.equal((changed.data as { review_url: string }).review_url, data.review_url);
  assert.deepEqual(await campaignRows(db), [{ name: "Open house", subject: "Drop in" }]);
});

test("on the board only add_campaign_draft proposes; the owner's Approve writes one change and Undo removes it", async () => {
  const { db, c, count } = await setup();
  db.exec("UPDATE settings SET campaigns = 1");
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "add_campaign_draft", DRAFT_ARGS);
  assert.match(answer.headline, /Approve on the board: .*\/pending\./);
  assert.match(answer.headline, /Add\n- Campaign draft "Open house": to people with person status Partner; subject "Come by"/);
  assert.equal((answer.data as { review_url?: string }).review_url, undefined);
  assert.deepEqual(await campaignRows(db), []);
  assert.equal(await count("audit_log"), audits);
  const id = (answer.data as { proposal: string }).proposal;
  assert.match(await fails(c, "apply_changes", { proposal: id }), /\/pending/);

  await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  assert.deepEqual(await campaignRows(db), [{ name: "Open house", subject: "Come by" }]);
  assert.equal(await count("audit_log"), audits + 1);
  const row = await db.prepare("SELECT id, tool, actor FROM audit_log ORDER BY rowid DESC LIMIT 1").first<{ id: string; tool: string; actor: string }>();
  assert.equal(row?.tool, "apply_changes");
  assert.equal(row?.actor, "owner");
  await undoChange({ db, now: NOW, actor: "owner", tool: "undo_change" }, row?.id ?? "");
  assert.deepEqual(await campaignRows(db), []);
});

test("on the board only update_campaign_draft proposes, and a draft edited since refuses the apply", async () => {
  const { db, c, count } = await setup();
  db.exec("UPDATE settings SET campaigns = 1");
  const added = await ok(c, "add_campaign_draft", DRAFT_ARGS);
  const campaignId = (added.data as { campaignId: string }).campaignId;
  await ok(c, "update_settings", { approveIn: "board" });
  const audits = await count("audit_log");
  const answer = await okText(c, "update_campaign_draft", { id: campaignId, subject: "Drop in" });
  assert.match(answer.headline, /Update\n- Campaign draft "Open house": subject "Come by" -> "Drop in"/);
  assert.equal(await count("audit_log"), audits);
  const id = (answer.data as { proposal: string }).proposal;
  await updateCampaignDraft({ db, now: NOW, actor: "owner", tool: "update_campaign_draft" }, campaignId, { subject: "Stop by" });
  await assert.rejects(applyChanges(owner(db), id, { extraOwnerEmails: [] }), /changed since this list was made/);
  assert.deepEqual(await campaignRows(db), [{ name: "Open house", subject: "Stop by" }]);

  const fresh = await okText(c, "update_campaign_draft", { id: campaignId, subject: "Drop in" });
  await applyChanges(owner(db), (fresh.data as { proposal: string }).proposal, { extraOwnerEmails: [] });
  assert.deepEqual(await campaignRows(db), [{ name: "Open house", subject: "Drop in" }]);
});

test("with campaigns off the draft tools refuse before anything is proposed", async () => {
  const { c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const proposals = await count("proposals");
  assert.match(await fails(c, "add_campaign_draft", DRAFT_ARGS), /campaigns are off/i);
  assert.match(await fails(c, "update_campaign_draft", { id: "cp_none", subject: "x" }), /campaigns are off/i);
  assert.equal(await count("proposals"), proposals);
});

test("a campaign that is no longer a draft refuses the update plainly under board approval", async () => {
  const { db, c, count } = await setup();
  db.exec("UPDATE settings SET campaigns = 1");
  const added = await ok(c, "add_campaign_draft", DRAFT_ARGS);
  const campaignId = (added.data as { campaignId: string }).campaignId;
  db.exec(`UPDATE campaigns SET status = 'scheduled' WHERE id = '${campaignId}'`);
  await ok(c, "update_settings", { approveIn: "board" });
  const proposals = await count("proposals");
  assert.match(await fails(c, "update_campaign_draft", { id: campaignId, subject: "Drop in" }), /^Only a draft can be edited/);
  assert.equal(await count("proposals"), proposals);
});
