import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { WORK_TYPES_SQL } from "../../tests/helpers/time-seed.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import { applyLineDiff, lineDiff, splitLines } from "./line-diff.ts";
import type { RecordAction } from "./proposal-actions.ts";
import { shownLines } from "./proposal-text.ts";
import { proposeChanges } from "./proposals.ts";
import { describeRule, parseRuleParams } from "./rules.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const DEPS = { extraOwnerEmails: [] };

async function setup() {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec("UPDATE settings SET ai_approval = 'board'");
  const ctx: Ctx = { db, now: NOW, actor: "ai", tool: "propose_changes" };
  const oldText = String((await db.prepare("SELECT markdown FROM rulebook WHERE name = 'voice'").first<string>("markdown")) ?? "");
  const propose = async (name: string, markdown: string): Promise<string> => {
    const answer = await proposeChanges(ctx, { actions: [{ action: "update_rulebook", name, markdown }] }, DEPS);
    assert.equal(answer.kind, "proposal", JSON.stringify(answer));
    return answer.kind === "proposal" ? answer.text : assert.fail();
  };
  return { propose, oldText };
}

test("a new document shows its whole text, line breaks kept", async () => {
  const { propose } = await setup();
  const markdown = "Quote in dollars.\n\nRound to the nearest ten.";
  const text = await propose("pricing", markdown);
  assert.ok(text.includes('Add\n- Rulebook "pricing": text Quote in dollars.\n  | \n  | Round to the nearest ten.'), text);
  const item = shownLines(text).find((line) => line.text.startsWith("Rulebook"));
  assert.equal(item?.text, `Rulebook "pricing": text ${markdown}`);
});

test("a replaced document shows exactly the lines that change", async () => {
  const { propose, oldText } = await setup();
  const old = splitLines(oldText);
  assert.ok(old.length >= 2);
  const next = [...old];
  next[0] = "A changed first line.";
  next.push("A new last line.");
  const text = await propose("voice", next.join("\n"));
  assert.ok(text.includes('Update\n- Rulebook "voice"\n'), text);
  const edits = lineDiff(old, next);
  const expected = [
    `  - line 1, removes: ${old[0]}`,
    "  - line 1, adds: A changed first line.",
    `  - line ${next.length}, adds: A new last line.`,
  ];
  assert.deepEqual(text.split("\n").filter((line) => line.startsWith("  - line ")), expected);
  assert.deepEqual(applyLineDiff(old, edits), next);
});

test("a blank line added to a replaced document shows (blank line)", async () => {
  const { propose, oldText } = await setup();
  const old = splitLines(oldText);
  const next = [...old.slice(0, 1), "", ...old.slice(1)];
  const text = await propose("voice", next.join("\n"));
  assert.ok(text.includes(", adds: (blank line)"), text);
  assert.deepEqual(applyLineDiff(old, lineDiff(old, next)), next);
});

test("a document of the largest size proposes", async () => {
  const { propose } = await setup();
  const text = await propose("pricing", "x".repeat(20_000));
  assert.ok(text.includes('Rulebook "pricing"'));
});

async function setupStages(options: { projects?: boolean } = {}) {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec("UPDATE settings SET ai_approval = 'board'");
  if (options.projects === true) db.exec("UPDATE settings SET projects = 1");
  const ctx: Ctx = { db, now: NOW, actor: "ai", tool: "propose_changes" };
  const propose = async (...actions: Record<string, unknown>[]): Promise<string> => {
    const answer = await proposeChanges(ctx, { actions: actions as RecordAction[] }, DEPS);
    assert.equal(answer.kind, "proposal", JSON.stringify(answer));
    return answer.kind === "proposal" ? answer.text : assert.fail();
  };
  return { db, propose };
}

const itemLines = (text: string) => text.split("\n").filter((line) => line.startsWith("- ") || line === "Add" || line === "Update");

const STAGES = "New inquiry, Replied, Call booked, Call done, Proposal sent, Won, Lost, Not now";

test("a stage added after another shows its kind and the new order", async () => {
  const { propose } = await setupStages();
  const text = await propose({ action: "add_stage", label: "Demo booked", kind: "open", after: "Call done" });
  assert.deepEqual(itemLines(text), [
    "Add",
    `- Stage "Demo booked": kind open; order ${STAGES} -> New inquiry, Replied, Call booked, Call done, Demo booked, Proposal sent, Won, Lost, Not now`,
  ]);
});

test("a stage moved shows the order before and after", async () => {
  const { propose } = await setupStages();
  const text = await propose({ action: "update_stage", stage: "proposal_sent", position: 2 });
  assert.deepEqual(itemLines(text), [
    "Update",
    `- Stage "Proposal sent": order ${STAGES} -> New inquiry, Proposal sent, Replied, Call booked, Call done, Won, Lost, Not now`,
  ]);
});

test("a renamed stage shows the new name, and a rule whose description names it shows too", async () => {
  const { db, propose } = await setupStages();
  const params = parseRuleParams({ type: "stage_followup", params: String(await db.prepare("SELECT params FROM rules WHERE id = 'ru_seed02'").first<string>("params")) });
  assert.ok(params !== null);
  await db.prepare("UPDATE rules SET description = ? WHERE id = 'ru_seed02'").bind(describeRule(params, "Call done")).run();
  const text = await propose({ action: "update_stage", stage: "call_done", label: "Call finished" });
  const lines = itemLines(text);
  assert.equal(lines[1], '- Stage "Call done": label "Call done" -> "Call finished"');
  assert.ok(lines.some((line) => line.startsWith("- Rule ru_seed02")), text);
  assert.ok(lines.every((line) => !line.includes("order ")), text);
});

test("an archived stage shows that it is archived and the order without it", async () => {
  const { db, propose } = await setupStages();
  db.exec("INSERT INTO stages (key, label, position, kind) VALUES ('spare', 'Spare', 5, 'open')");
  db.exec("UPDATE stages SET position = position + 1 WHERE key IN ('proposal_sent', 'won', 'lost', 'not_now')");
  const text = await propose({ action: "archive_stage", stage: "spare" });
  assert.deepEqual(itemLines(text), [
    "Update",
    `- Stage "Spare": archive; order New inquiry, Replied, Call booked, Call done, Spare, Proposal sent, Won, Lost, Not now -> ${STAGES}`,
  ]);
});

test("a stage label with a hidden character is shown with the character named", async () => {
  const { propose } = await setupStages();
  const text = await propose({ action: "add_stage", label: `Demo${String.fromCodePoint(0x200b)}booked` });
  assert.ok(text.includes('Stage "Demo[U+200B]booked"'), text);
});

test("project statuses show kind, rename, order and archive in plain words", async () => {
  const { propose } = await setupStages({ projects: true });
  assert.deepEqual(itemLines(await propose({ action: "add_project_status", label: "Waiting on client", kind: "open", position: 2 })), [
    "Add",
    '- Project status "Waiting on client": kind open; order Active, On hold, Done -> Active, Waiting on client, On hold, Done',
  ]);
  assert.deepEqual(itemLines(await propose({ action: "update_project_status", key: "on_hold", label: "Paused", kind: "closed", position: 1 })), [
    "Update",
    '- Project status "On hold": label "On hold" -> "Paused"; kind open -> closed; order Active, On hold, Done -> Paused, Active, Done',
  ]);
  assert.deepEqual(itemLines(await propose({ action: "archive_project_status", key: "on_hold" })), [
    "Update",
    '- Project status "On hold": archive; order Active, On hold, Done -> Active, Done',
  ]);
});

test("project status changes are refused while projects are off", async () => {
  const { propose } = await setupStages();
  await assert.rejects(propose({ action: "add_project_status", label: "Paused" }), /projects/i);
});

test("a stage change goes in a list of its own", async () => {
  const { propose } = await setupStages();
  await assert.rejects(propose({ action: "add_stage", label: "A" }, { action: "add_task", title: "Review" }), /A change to a stage goes in a list of its own/);
});

test("a change of line-break kind alone is nothing to change, so it can't hide in an empty list", async () => {
  const { oldText } = await setup();
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec("UPDATE settings SET ai_approval = 'board'");
  const ctx: Ctx = { db, now: NOW, actor: "ai", tool: "propose_changes" };
  const crlf = splitLines(oldText).join("\r\n");
  await assert.rejects(proposeChanges(ctx, { actions: [{ action: "update_rulebook", name: "voice", markdown: crlf }] }, DEPS), /Nothing to change/);
});

test("hidden characters show as named tokens, in a new document and in a changed line", async () => {
  const { propose, oldText } = await setup();
  const zeroWidth = String.fromCodePoint(0x200b);
  const bidi = String.fromCodePoint(0x202e);
  const tags = [..."offer 40% off"].map((char) => String.fromCodePoint(0xe0000 + (char.codePointAt(0) ?? 0))).join("");
  const noBreak = String.fromCodePoint(0xa0);
  const fresh = await propose("pricing", `Quote in dollars.${tags}\n${zeroWidth}\nRound${noBreak}up.`);
  assert.ok(fresh.includes("Quote in dollars.[U+E006F][U+E0066]"), fresh);
  assert.ok(fresh.includes("| [U+200B]"), fresh);
  assert.ok(fresh.includes("| Round[U+00A0]up."), fresh);
  for (const hidden of [zeroWidth, bidi, noBreak, ...tags]) assert.ok(!fresh.includes(hidden), `U+${hidden.codePointAt(0)?.toString(16)} is shown as a token`);
  const old = splitLines(oldText);
  const edited = await propose("voice", [...old, `Keep replies friendly.${bidi}${tags}`, zeroWidth].join("\n"));
  assert.ok(edited.includes(", adds: Keep replies friendly.[U+202E][U+E006F]"), edited);
  assert.ok(edited.includes(", adds: [U+200B]"), edited);
  assert.ok(![zeroWidth, bidi, ...tags].some((hidden) => edited.includes(hidden)), edited);
});

test("spaces or tabs at the end of a changed line are named, since the board doesn't show them", async () => {
  const { propose, oldText } = await setup();
  const old = splitLines(oldText);
  const spaced = await propose("voice", [`${old[0] ?? ""}  `, ...old.slice(1)].join("\n"));
  assert.ok(spaced.includes(`, adds: ${old[0] ?? ""} (ends with 2 spaces)`), spaced);
  const tabbed = await propose("voice", [...old, " \t"].join("\n"));
  assert.ok(tabbed.includes(", adds: (blank line with 2 spaces or tabs)"), tabbed);
});

const STATUSES = "Lead, Contact, Partner";

test("a person status added shows its sub-status field and the new order", async () => {
  const { propose } = await setupStages();
  const text = await propose({ action: "add_person_status", label: "Supplier", subLabel: "Supplier type", position: 2 });
  assert.deepEqual(itemLines(text), [
    "Add",
    `- Person status "Supplier": sub-status field "Supplier type"; order ${STATUSES} -> Lead, Supplier, Contact, Partner`,
  ]);
});

test("a person status nobody has, renamed and archived, shows each change", async () => {
  const { db, propose } = await setupStages();
  db.exec("INSERT INTO person_statuses (key, label, position, sub_label) VALUES ('supplier', 'Supplier', 4, 'Sub-status')");
  const text = await propose({ action: "update_person_status", status: "supplier", label: "Vendor", subLabel: "Vendor type", archived: true });
  assert.deepEqual(itemLines(text), [
    "Update",
    `- Person status "Supplier": label "Supplier" -> "Vendor"; sub-status field "Sub-status" -> "Vendor type"; archive; order ${STATUSES}, Supplier -> ${STATUSES}`,
  ]);
});

test("a sub-status is named with its status and shows that status's order only", async () => {
  const { propose } = await setupStages();
  const text = await propose({ action: "add_sub_status", status: "partner", label: "Wholesale" });
  assert.deepEqual(itemLines(text), ["Add", '- Sub-status "Wholesale" of "Partner": order (none) -> Wholesale']);
});

test("a sub-status moved shows the order inside its own status", async () => {
  const { propose } = await setupStages();
  const text = await propose({ action: "update_sub_status", status: "lead", subStatus: "bad", position: 1 });
  assert.deepEqual(itemLines(text), [
    "Update",
    '- Sub-status "Bad lead" of "Lead": order New, Contacted, Not now, Not a fit, Bad lead -> Bad lead, New, Contacted, Not now, Not a fit',
  ]);
});

test("a choice field added shows its type and every choice in order", async () => {
  const { propose } = await setupStages();
  assert.deepEqual(itemLines(await propose({ action: "add_field", entity: "deal", label: "Budget", type: "choice", choices: ["Small", "Medium", "Large"] })), [
    "Add",
    '- Field "Budget" on deals: type choice; choices "Small", "Medium", "Large"',
  ]);
  assert.deepEqual(itemLines(await propose({ action: "add_field", entity: "contact", label: "Birthday", type: "date" })), [
    "Add",
    '- Field "Birthday" on people: type date',
  ]);
});

test("choices added to a field, a rename and an archive show before and after", async () => {
  const { db, propose } = await setupStages();
  db.exec("INSERT INTO field_defs (id, entity, key, label, type, choices) VALUES ('fd_size', 'deal', 'size', 'Size', 'choice', '[\"Small\",\"Medium\"]')");
  assert.deepEqual(itemLines(await propose({ action: "update_field", field: "fd_size", choices: ["Small", "Medium", "Large"] })), [
    "Update",
    '- Field "Size" on deals: choices "Small", "Medium" -> "Small", "Medium", "Large"',
  ]);
  assert.deepEqual(itemLines(await propose({ action: "update_field", field: "fd_size", label: "Deal size", archived: true })), [
    "Update",
    '- Field "Size" on deals: label "Size" -> "Deal size"; archive',
  ]);
});

test("a field label or choice with a hidden character is shown with the character named", async () => {
  const { propose } = await setupStages();
  const text = await propose({
    action: "add_field",
    entity: "deal",
    label: `Bud${String.fromCodePoint(0x200b)}get`,
    type: "choice",
    choices: [`A${String.fromCodePoint(0x202e)}B`],
  });
  assert.ok(text.includes('Field "Bud[U+200B]get"') && text.includes('"A[U+202E]B"'), text);
});

test("a choice with a comma or a quote in it reads as one choice", async () => {
  const { propose } = await setupStages();
  const one = itemLines(await propose({ action: "add_field", entity: "deal", label: "Budget", type: "choice", choices: ["Small, Medium", "Large"] }));
  const two = itemLines(await propose({ action: "add_field", entity: "deal", label: "Budget", type: "choice", choices: ["Small", "Medium", "Large"] }));
  assert.equal(one[1], '- Field "Budget" on deals: type choice; choices "Small, Medium", "Large"');
  assert.notEqual(one[1], two[1]);
  const quoted = itemLines(await propose({ action: "add_field", entity: "deal", label: "Budget", type: "choice", choices: ['Small", "Medium'] }));
  assert.equal(quoted[1], '- Field "Budget" on deals: type choice; choices "Small\\", \\"Medium"');
});

test("a new stage whose key is taken by an archived one shows the key it will get", async () => {
  const { db, propose } = await setupStages();
  db.exec("INSERT INTO stages (key, label, position, kind, archived) VALUES ('demo_booked', 'Old demo', 9, 'open', 1)");
  const taken = itemLines(await propose({ action: "add_stage", label: "Demo booked" }));
  assert.ok(taken[1]?.includes("; key demo_booked_2;"), taken.join("\n"));
  const plain = itemLines(await propose({ action: "add_stage", label: "Site visit" }));
  assert.ok(!(plain[1] ?? "").includes("key "), plain.join("\n"));
});

test("a field or status whose key is taken shows the key too", async () => {
  const { db, propose } = await setupStages({ projects: true });
  db.exec("INSERT INTO field_defs (id, entity, key, label, type, archived) VALUES ('fd_old', 'deal', 'budget', 'Old budget', 'text', 1)");
  assert.equal(
    itemLines(await propose({ action: "add_field", entity: "deal", label: "Budget", type: "text" }))[1],
    '- Field "Budget" on deals: type text; key budget_2',
  );
  db.exec("INSERT INTO project_statuses (key, label, position, kind, archived) VALUES ('paused', 'Old', 9, 'open', 1)");
  assert.ok(itemLines(await propose({ action: "add_project_status", label: "Paused" }))[1]?.includes("key paused_2"));
});

const VIEWS_SEED =
  "INSERT INTO views (id, name, module, filters, sort, layout, columns, position) VALUES " +
  "('vw_one', 'Partners', 'people', '{\"person_status\":\"partner\"}', 'name-asc', 'cards', '[\"name\",\"business\"]', 1), " +
  "('vw_two', 'Allies', 'people', '{}', 'name-asc', 'cards', '[\"name\"]', 2)";

test("a people view added shows its filters, sort, layout, columns and place in the board's words", async () => {
  const { db, propose } = await setupStages();
  db.exec(VIEWS_SEED);
  db.exec("INSERT INTO field_defs (id, entity, key, label, type) VALUES ('fd_tier', 'contact', 'tier', 'Tier', 'text')");
  const text = await propose({
    action: "add_view",
    name: "Referrals",
    module: "people",
    filters: { personStatus: "partner", source: "referral" },
    sort: "created",
    layout: "table",
    columns: ["name", "Email", "tier"],
    position: 1,
  });
  assert.deepEqual(itemLines(text), [
    "Add",
    '- View "Referrals" (people): filters person status Partner, source "referral"; sort newest first; layout table; columns Name, Email, Tier; order Partners, Allies -> Referrals, Partners, Allies',
  ]);
});

test("a view with no filters says so, and a view renamed and moved shows each change", async () => {
  const { db, propose } = await setupStages();
  db.exec(VIEWS_SEED);
  assert.ok(itemLines(await propose({ action: "add_view", name: "Everyone", module: "people" }))[1]?.includes("filters (none);"));
  assert.deepEqual(itemLines(await propose({ action: "update_view", view: "Allies", name: "Friends", position: 1, filters: { source: "referral" }, sort: "business", direction: "desc" })), [
    "Update",
    '- View "Allies" (people): name "Allies" -> "Friends"; filters (none) -> source "referral"; sort by name, A to Z -> by account, Z to A; order Partners, Allies -> Friends, Partners',
  ]);
});

test("a view archived shows archive and the order without it, scoped to its own module", async () => {
  const { db, propose } = await setupStages();
  db.exec(VIEWS_SEED);
  db.exec("INSERT INTO views (id, name, module, filters, sort, layout, columns, position) VALUES ('vw_deals', 'Big', 'deals', '{}', 'value-desc', 'cards', '[\"deal\"]', 1)");
  assert.deepEqual(itemLines(await propose({ action: "archive_view", view: "vw_one" })), [
    "Update",
    '- View "Partners" (people): archive; order Partners, Allies -> Allies',
  ]);
});

test("a view name or search text with a hidden character is shown with the character named", async () => {
  const { propose } = await setupStages();
  const text = await propose({ action: "add_view", name: `Par${String.fromCodePoint(0x200b)}tners`, module: "people", filters: { q: `a${String.fromCodePoint(0x202e)}b` } });
  assert.ok(text.includes('View "Par[U+200B]tners"') && text.includes("a[U+202E]b"), text);
});

test("a view's search text is shown whole and quoted, so a long one or one with a quote can't hide or fake a filter", async () => {
  const { propose } = await setupStages();
  const long = `${"a".repeat(60)}${"z".repeat(40)}`;
  assert.ok(itemLines(await propose({ action: "add_view", name: "Long", module: "people", filters: { q: long } }))[1]?.includes(`search "${long}";`));
  const sneaky = itemLines(await propose({ action: "add_view", name: "Sneaky", module: "people", filters: { q: 'x", stage Won' } }));
  assert.ok(sneaky[1]?.includes('filters search "x\\", stage Won";'), sneaky.join("\n"));
  const nbsp = itemLines(await propose({ action: "add_view", name: "Spaced", module: "people", filters: { source: `trade${String.fromCodePoint(0xa0)}show` } }));
  assert.ok(nbsp[1]?.includes('source "trade[U+00A0]show"'), nbsp.join("\n"));
});

test("a label with a separator in it reads as one quoted value", async () => {
  const { propose } = await setupStages();
  const lines = itemLines(await propose({ action: "update_stage", stage: "call_done", label: "Demo; kind won" }));
  assert.ok(lines[1]?.startsWith('- Stage "Call done": label "Call done" -> "Demo; kind won"'), lines.join("\n"));
});

test("a projects view is refused while projects are off, before it is proposed", async () => {
  const { propose } = await setupStages();
  await assert.rejects(propose({ action: "add_view", name: "Running", module: "projects" }), /projects/i);
});

async function setupTime() {
  const made = await setupStages();
  made.db.exec(`UPDATE settings SET time_tracking = 1;
    ${WORK_TYPES_SQL};
    INSERT INTO work_types (id, name, hourly_rate, billable_default, position, archived) VALUES ('wt_old', 'Old', 60, 1, 3, 1);
    INSERT INTO client_rates (id, work_type_id, contact_id, hourly_rate) VALUES ('cr_pat', 'wt_design', 'ct_seed01', 80)`);
  return made;
}

test("a work type added shows its rate and whether it is billable by default", async () => {
  const { propose } = await setupTime();
  assert.deepEqual(itemLines(await propose({ action: "add_work_type", name: "Drawings", hourlyRate: 95 })), ["Add", '- Work type "Drawings": rate $95.00/h; billable by default']);
  assert.deepEqual(itemLines(await propose({ action: "add_work_type", name: "Site visits", billableDefault: false })), ["Add", '- Work type "Site visits": no rate; not billable by default']);
});

test("a work type updated shows only the parts that change", async () => {
  const { propose } = await setupTime();
  const line = async (patch: Record<string, unknown>) => itemLines(await propose({ action: "update_work_type", workType: "wt_design", ...patch }));
  assert.deepEqual(await line({ name: "Design work" }), ["Update", '- Work type "Design": name "Design" -> "Design work"']);
  assert.deepEqual(await line({ hourlyRate: 110 }), ["Update", '- Work type "Design": rate $95.00/h -> $110.00/h']);
  assert.deepEqual(await line({ hourlyRate: null }), ["Update", '- Work type "Design": rate $95.00/h -> no rate']);
  assert.deepEqual(await line({ billableDefault: false }), ["Update", '- Work type "Design": billable by default -> not billable by default']);
  assert.deepEqual(await line({ archived: true }), ["Update", '- Work type "Design": archive']);
  assert.deepEqual(await line({ name: "Plans", hourlyRate: 100, archived: true }), ["Update", '- Work type "Design": name "Design" -> "Plans"; rate $95.00/h -> $100.00/h; archive']);
});

test("a work type restored says it goes last", async () => {
  const { propose } = await setupTime();
  assert.deepEqual(itemLines(await propose({ action: "update_work_type", workType: "wt_old", archived: false })), ["Update", '- Work type "Old": bring back (goes last in the order)']);
});

test("a work type name with a quote or a hidden character is shown quoted and named", async () => {
  const { propose } = await setupTime();
  const odd = `Say "hi"${String.fromCodePoint(0xa0)}now`;
  assert.deepEqual(itemLines(await propose({ action: "add_work_type", name: odd })), ["Add", '- Work type "Say \\"hi\\"[U+00A0]now": no rate; billable by default']);
});

test("a client rate set, changed or cleared names the person and the work type", async () => {
  const { propose } = await setupTime();
  assert.deepEqual(itemLines(await propose({ action: "set_client_rate", workType: "wt_admin", contact: "ct_seed01", hourlyRate: 70 })), [
    "Add",
    '- Client rate for "Pat Example" (ct_seed01), work type "Admin": set $70.00/h (the work type has no rate)',
  ]);
  assert.deepEqual(itemLines(await propose({ action: "set_client_rate", workType: "wt_design", contact: "ct_seed01", hourlyRate: 110 })), [
    "Update",
    '- Client rate for "Pat Example" (ct_seed01), work type "Design": $80.00/h -> $110.00/h',
  ]);
  assert.deepEqual(itemLines(await propose({ action: "set_client_rate", workType: "wt_design", contact: "ct_seed01", hourlyRate: null })), [
    "Update",
    '- Client rate for "Pat Example" (ct_seed01), work type "Design": clear (back to the work type\'s $95.00/h)',
  ]);
});

test("a work type or client rate is refused before it is proposed while time tracking is off", async () => {
  const { propose, db } = await setupStages();
  const before = await db.prepare("SELECT COUNT(*) AS n FROM proposals").first<number>("n");
  await assert.rejects(propose({ action: "add_work_type", name: "Drawings" }), /time tracking/i);
  await assert.rejects(propose({ action: "set_client_rate", workType: "Design", contact: "ct_seed01", hourlyRate: 1 }), /time tracking/i);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM proposals").first<number>("n"), before);
});
