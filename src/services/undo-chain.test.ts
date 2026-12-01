// Undoing later changes first, newest first (decisions 0009 and 0066): a change that was itself undone no longer stands
// in the way of the one before it, and a change that was not undone still does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { countingDb } from "../../tests/helpers/counting-db.ts";
import type { ContactRow, Db, DealRow } from "../db/db.ts";
import { openTestDb } from "../db/sqlite-d1.ts";
import { logActivity } from "./activities.ts";
import { addContact } from "./add-contact.ts";
import { addDeal } from "./add-deal.ts";
import { archiveDeal } from "./archive-deal.ts";
import { commitChange, type Ctx, type RowChange } from "./change.ts";
import { updateContact } from "./contacts.ts";
import { updateDeal } from "./deals.ts";
import { UserError } from "./errors.ts";
import { addLead, qualifyLead } from "./leads.ts";
import { updateRulebook } from "./rulebook.ts";
import { addRule, pauseRule, updateRule } from "./rules.ts";
import { updateSettings } from "./settings.ts";
import { updateStage } from "./stages.ts";
import { addTask, completeTask, updateTask } from "./tasks.ts";
import { undoChange } from "./undo.ts";

const START = Date.parse("2026-11-19T18:00:00.000Z");

/** Each call is a minute later than the one before, as an owner's taps are. */
function clock(db: Db) {
  let minutes = 0;
  return (tool: string): Ctx => ({ db, now: new Date(START + 60_000 * minutes++), actor: "owner", tool });
}

const dealRow = (db: Db, id: string) => db.prepare("SELECT * FROM deals WHERE id = ?").bind(id).first<DealRow>();
const contactRow = (db: Db, id: string) => db.prepare("SELECT * FROM contacts WHERE id = ?").bind(id).first<ContactRow>();
const rows = async (db: Db, table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;
const plain = <T extends { version: number; updated_at: string }>(row: T | null) => row && { ...row, version: 0, updated_at: "" };

async function refused(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => assert.fail("expected the undo to be refused"),
    (e: unknown) => e,
  );
  assert.ok(error instanceof UserError, `expected a UserError, got ${String(error)}`);
  return error.message;
}

async function setup() {
  const db = await openTestDb();
  const at = clock(db);
  const added = await addDeal(at("add_deal"), { name: "Pat Example", dealTitle: "Website refresh" });
  return { db, at, ...added };
}

test("three moves of one deal are undone newest first, each back to the state before it", async () => {
  const { db, at, dealId } = await setup();
  const states = [plain(await dealRow(db, dealId))];
  const moves: string[] = [];
  for (const stage of ["replied", "call_booked", "won"]) {
    moves.push((await updateDeal(at("update_deal"), dealId, { stage })).changeId);
    states.push(plain(await dealRow(db, dealId)));
  }
  for (let i = moves.length - 1; i >= 0; i--) {
    await undoChange(at("undo_change"), moves[i] ?? "");
    assert.deepEqual(plain(await dealRow(db, dealId)), states[i], `after undoing move ${i + 1}`);
  }
  assert.equal(await rows(db, "write_guard"), 0);
});

test("a new lead, its call, Qualify, a move and Won are all taken back, down to no records", async () => {
  const db = await openTestDb();
  const at = clock(db);
  const before = { contacts: await rows(db, "contacts"), deals: await rows(db, "deals"), activities: await rows(db, "activities") };
  const lead = await addLead(at("add_lead"), { name: "Riley Example", phone: "555-0100" });
  const call = await logActivity(at("log_activity"), { contactId: lead.contactId, type: "call", summary: "Called." });
  const qualified = await qualifyLead(at("qualify_lead"), { contact: lead.contactId, dealTitle: "New site" });
  assert.ok(qualified.dealId);
  const moved = await updateDeal(at("update_deal"), qualified.dealId, { stage: "call_booked" });
  const won = await updateDeal(at("update_deal"), qualified.dealId, { stage: "won" });
  for (const change of [won, moved, qualified, call, lead]) await undoChange(at("undo_change"), change.changeId);
  assert.deepEqual({ contacts: await rows(db, "contacts"), deals: await rows(db, "deals"), activities: await rows(db, "activities") }, before);
});

test("a change below another one that still stands is refused, and works once that one is undone", async () => {
  const { db, at, dealId } = await setup();
  const move = await updateDeal(at("update_deal"), dealId, { stage: "replied" });
  const step = await updateDeal(at("update_deal"), dealId, { nextStep: "Send times" });
  const value = await updateDeal(at("update_deal"), dealId, { value: 900 });
  await undoChange(at("undo_change"), value.changeId);
  assert.match(await refused(undoChange(at("undo_change"), move.changeId)), /deal "Website refresh" changed since/);
  await undoChange(at("undo_change"), step.changeId);
  await undoChange(at("undo_change"), move.changeId);
  assert.equal((await dealRow(db, dealId))?.stage_key, "new_inquiry");
});

test("a value changed and put back by hand is still a later change: refused", async () => {
  const { db, at, dealId } = await setup();
  const first = await updateDeal(at("update_deal"), dealId, { value: 500 });
  await updateDeal(at("update_deal"), dealId, { value: 900 });
  await updateDeal(at("update_deal"), dealId, { value: 500 });
  assert.match(await refused(undoChange(at("undo_change"), first.changeId)), /changed since/);
  assert.equal((await dealRow(db, dealId))?.value, 500);
});

test("an undone change hides no edit made before or after it", async () => {
  const { at, dealId } = await setup();
  const move = await updateDeal(at("update_deal"), dealId, { stage: "replied" });
  const value = await updateDeal(at("update_deal"), dealId, { value: 900 });
  await undoChange(at("undo_change"), value.changeId);
  await updateDeal(at("update_deal"), dealId, { nextStep: "Call" });
  assert.match(await refused(undoChange(at("undo_change"), move.changeId)), /changed since/);
  // A row written outside the log (no audit row accounts for its version) is refused too, whatever its values are.
  const other = await setup();
  const moved = await updateDeal(other.at("update_deal"), other.dealId, { stage: "replied" });
  const later = await updateDeal(other.at("update_deal"), other.dealId, { value: 900 });
  await undoChange(other.at("undo_change"), later.changeId);
  await other.db.prepare("UPDATE deals SET version = version + 1 WHERE id = ?").bind(other.dealId).run();
  assert.match(await refused(undoChange(other.at("undo_change"), moved.changeId)), /changed since/);
});

test("the same change made again and undone again, several times, still unwinds", async () => {
  const { db, at, dealId } = await setup();
  const move = await updateDeal(at("update_deal"), dealId, { stage: "replied" });
  for (let i = 0; i < 3; i++) {
    const value = await updateDeal(at("update_deal"), dealId, { value: 100 + i });
    const step = await updateDeal(at("update_deal"), dealId, { nextStep: `Step ${i}` });
    await undoChange(at("undo_change"), step.changeId);
    await undoChange(at("undo_change"), value.changeId);
  }
  await undoChange(at("undo_change"), move.changeId);
  assert.equal((await dealRow(db, dealId))?.stage_key, "new_inquiry");
});

test("changes of two records unwind when they share only one of them", async () => {
  const { db, at, dealId, contactId } = await setup();
  const person = plain(await contactRow(db, contactId));
  const deal = plain(await dealRow(db, dealId));
  const won = await updateDeal(at("update_deal"), dealId, { stage: "won" }); // the deal, and the person becomes a Client
  const phone = await updateContact(at("update_contact"), contactId, { phone: "555-0101" });
  await undoChange(at("undo_change"), phone.changeId);
  await undoChange(at("undo_change"), won.changeId);
  assert.deepEqual(plain(await contactRow(db, contactId)), person);
  assert.deepEqual(plain(await dealRow(db, dealId)), deal);
});

test("a task edited, done and archived with its deal unwinds", async () => {
  const { db, at, dealId, contactId } = await setup();
  const task = await addTask(at("add_task"), { dealId, title: "Call back" });
  const edit = await updateTask(at("update_task"), task.taskId, { title: "Call Pat back" });
  const archived = await archiveDeal(at("archive_deal"), dealId);
  const done = await completeTask(at("complete_task"), task.taskId);
  for (const change of [done, archived, edit, task]) await undoChange(at("undo_change"), change.changeId);
  assert.equal(await rows(db, "tasks"), 0);
  assert.equal((await dealRow(db, dealId))?.archived, 0);
  assert.equal((await contactRow(db, contactId))?.name, "Pat Example");
});

test("two undos of one chain at the same moment: one wins, the other is refused and writes nothing", async () => {
  const { db, at, dealId } = await setup();
  const move = await updateDeal(at("update_deal"), dealId, { stage: "replied" });
  const value = await updateDeal(at("update_deal"), dealId, { value: 900 });
  await undoChange(at("undo_change"), value.changeId);
  const results = await Promise.allSettled([undoChange(at("undo_change"), move.changeId), undoChange(at("undo_change"), move.changeId)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await dealRow(db, dealId))?.stage_key, "new_inquiry");
  assert.equal(await rows(db, "write_guard"), 0);
});

test("rows with other keys unwind: the settings, a stage and a rulebook document", async () => {
  const db = await openTestDb();
  const at = clock(db);
  const name = () => db.prepare("SELECT business_name AS v FROM settings").first<string>("v");
  const was = await name();
  const one = await updateSettings(at("update_settings"), { businessName: "Example One" });
  const two = await updateSettings(at("update_settings"), { businessName: "Example Two" });
  await undoChange(at("undo_change"), two.changeId);
  await undoChange(at("undo_change"), one.changeId);
  assert.equal(await name(), was);

  const label = () => db.prepare("SELECT label AS v FROM stages WHERE key = 'replied'").first<string>("v");
  const before = await label();
  const first = await updateStage(at("update_stage"), "replied", { label: "Answered" });
  const second = await updateStage(at("update_stage"), "replied", { label: "Wrote back" });
  await undoChange(at("undo_change"), second.changeId);
  await undoChange(at("undo_change"), first.changeId);
  assert.equal(await label(), before);

  const text = () => db.prepare("SELECT markdown AS v FROM rulebook WHERE name = 'voice'").first<string>("v");
  const start = await updateRulebook(at("update_rulebook"), "voice", "Short and plain.");
  const added = await updateRulebook(at("update_rulebook"), "voice", "Warm.");
  const last = await updateRulebook(at("update_rulebook"), "voice", "Formal.");
  await undoChange(at("undo_change"), last.changeId);
  await undoChange(at("undo_change"), added.changeId);
  assert.equal(await text(), "Short and plain.");
  await undoChange(at("undo_change"), start.changeId);
});

test("an edit that stands on one row of a change refuses it, though the other row's later changes were undone", async () => {
  const { db, at, dealId, contactId } = await setup();
  const won = await updateDeal(at("update_deal"), dealId, { stage: "won" });
  const value = await updateDeal(at("update_deal"), dealId, { value: 900 });
  await undoChange(at("undo_change"), value.changeId);
  await updateContact(at("update_contact"), contactId, { phone: "555-0101" });
  assert.match(await refused(undoChange(at("undo_change"), won.changeId)), /contact Pat Example changed since/);
  assert.equal((await dealRow(db, dealId))?.stage_key, "won");
});

test("an add whose edits were undone is still refused while something new points at it", async () => {
  const { at, dealId, changeId } = await setup();
  const value = await updateDeal(at("update_deal"), dealId, { value: 900 });
  await undoChange(at("undo_change"), value.changeId);
  await addTask(at("add_task"), { dealId, title: "Call back" });
  assert.match(await refused(undoChange(at("undo_change"), changeId)), /other records now depend on it \(1 task\)/);
});

test("a rule edited, paused and un-paused by an undo keeps its cut-over: the edit's undo is refused", async () => {
  const db = await openTestDb();
  const at = clock(db);
  const { ruleId } = await addRule(at("add_rule"), { type: "on_stage_enter", stage: "proposal_sent", title: "Prepare {contact}", dueInDays: 1 });
  const edit = await updateRule(at("update_rule"), ruleId, { dueInDays: 2 });
  const paused = await pauseRule(at("pause_rule"), ruleId);
  await undoChange(at("undo_change"), paused.changeId);
  assert.match(await refused(undoChange(at("undo_change"), edit.changeId)), /changed since/);
});

test("past 100 undos of one record the walk stops and the change is refused, with nothing written", async () => {
  const { db, at, dealId } = await setup();
  const move = await updateDeal(at("update_deal"), dealId, { stage: "replied" });
  const bump = async () => undoChange(at("undo_change"), (await updateDeal(at("update_deal"), dealId, { value: 900 })).changeId);
  for (let i = 0; i < 100; i++) await bump();
  const last = await updateDeal(at("update_deal"), dealId, { nextStep: "Call" });
  await undoChange(at("undo_change"), last.changeId);
  const before = await dealRow(db, dealId);
  assert.match(await refused(undoChange(at("undo_change"), move.changeId)), /changed since/);
  assert.deepEqual(await dealRow(db, dealId), before);
});

test("a bulk change kept in several parts unwinds below another one, and the reads don't grow with the rows", async () => {
  const db = await openTestDb();
  const at = clock(db);
  const people: ContactRow[] = [];
  for (let i = 0; i < 300; i++) {
    const added = await addContact(at("add_contact"), { name: `Pat Example ${i}`, notes: "x".repeat(900) });
    const row = await contactRow(db, added.contactId);
    assert.ok(row);
    people.push(row);
  }
  const edit = async (from: ContactRow[], source: string) => {
    const ctx = at("import");
    const changes: RowChange[] = from.map((row) => ({
      table: "contacts",
      id: row.id,
      before: row as RowChange["before"],
      after: { ...row, source, version: row.version + 1, updated_at: ctx.now.toISOString() } as RowChange["after"],
    }));
    const done = await commitChange(ctx, { target: { table: "contacts", id: people[0]?.id ?? "" }, summary: `Set ${source}`, changes, bulk: true });
    return { done, rows: changes.map((change) => change.after as unknown as ContactRow) };
  };
  const first = await edit(people, "fair");
  const second = await edit(first.rows, "show");
  const parts = await db.prepare("SELECT parts AS v FROM audit_log WHERE id = ?").bind(first.done.changeId).first<number>("v");
  assert.ok((parts ?? 0) > 1, `${parts} parts`);
  await undoChange(at("undo_change"), second.done.changeId);
  const counted = countingDb(db);
  await undoChange({ ...at("undo_change"), db: counted }, first.done.changeId);
  const sources = await db.prepare("SELECT DISTINCT source FROM contacts").all<{ source: string | null }>();
  assert.deepEqual(sources.results.map((row) => row.source), [null]);
  assert.ok(counted.calls <= 40, `${counted.calls} D1 calls`);
});
