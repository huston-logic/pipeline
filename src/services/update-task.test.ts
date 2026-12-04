// update_task: one proposal action that sets a task's status, blocked reason, title, description and due date in one change.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import type { Db } from "../db/db.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import { type RecordAction } from "./proposal-actions.ts";
import { applyChanges, proposeChanges } from "./proposals.ts";
import { listTaskItems } from "./read.ts";
import { undoChange } from "./undo.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const DEPS = { extraOwnerEmails: [] };
const ctxFor = (db: Db, tool = "propose_changes"): Ctx => ({ db, now: NOW, actor: "ai", tool });
const stored = async (db: Db, id: string) =>
  ({ ...(await db.prepare("SELECT title, description, due_at, status, done_at, blocked_reason, version FROM tasks WHERE id = ?").bind(id).first()) });

async function setup() {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec("UPDATE settings SET projects = 1");
  db.exec("INSERT INTO projects (id, name, contact_id, status_key) VALUES ('pj_seed01', 'Retrofit', 'ct_seed01', 'active')");
  db.exec("INSERT INTO tasks (id, contact_id, project_id, position, title) VALUES ('tk_par', 'ct_seed01', 'pj_seed01', 1, 'Order anchors')");
  db.exec("INSERT INTO tasks (id, contact_id, project_id, parent_id, position, title) VALUES ('tk_kid', 'ct_seed01', 'pj_seed01', 'tk_par', 1, 'Check length')");
  return db;
}

async function proposeText(db: Db, actions: RecordAction[]) {
  const answer = await proposeChanges(ctxFor(db), { actions }, DEPS);
  assert.equal(answer.kind, "proposal", JSON.stringify(answer));
  return answer.kind === "proposal" ? answer : assert.fail();
}

test("a status change shows the fixed labels, never the raw keys", async () => {
  const db = await setup();
  const { text } = await proposeText(db, [{ action: "update_task", task: "tk_seed02", status: "in_progress" }]);
  assert.match(text, /status Not started -> In progress/);
  assert.doesNotMatch(text, /not_started|in_progress/);
});

test("a blocked reason is shown, and completing a Blocked task shows the reason cleared", async () => {
  const db = await setup();
  const blocked = await proposeText(db, [{ action: "update_task", task: "tk_seed02", status: "blocked", blockedReason: "Waiting on the quote" }]);
  assert.match(blocked.text, /status Not started -> Blocked; blocked reason \(none\) -> Waiting on the quote/);
  db.exec("UPDATE tasks SET status = 'blocked', blocked_reason = 'Waiting on the quote' WHERE id = 'tk_seed02'");
  const done = await proposeText(db, [{ action: "update_task", task: "tk_seed02", status: "completed" }]);
  assert.match(done.text, /blocked reason Waiting on the quote -> \(cleared\)/);
  assert.match(done.text, /done /);
});

test("one action edits and sets the status in one change; undo restores the row exactly", async () => {
  const db = await setup();
  const original = await stored(db, "tk_seed02");
  const { id } = await proposeText(db, [
    { action: "update_task", task: "tk_seed02", title: "Call Casey back", description: "Ring twice.", dueAt: "2026-11-24", status: "blocked", blockedReason: "Waiting on Casey" },
  ]);
  const applied = await applyChanges(ctxFor(db, "apply_changes"), id, DEPS);
  assert.doesNotMatch(applied.summary, /Waiting on Casey/);
  const after = await stored(db, "tk_seed02");
  assert.deepEqual({ ...after, version: 0 }, {
    title: "Call Casey back", description: "Ring twice.", due_at: "2026-11-24T08:00:00.000Z", status: "blocked", done_at: null, blocked_reason: "Waiting on Casey", version: 0,
  });
  assert.equal(after.version, Number(original.version) + 1);
  await undoChange(ctxFor(db, "undo_change"), applied.changeId);
  assert.deepEqual({ ...(await stored(db, "tk_seed02")), version: 0 }, { ...original, version: 0 });
});

test("a closed task is reopened and edited in the same action, and refused without the reopen", async () => {
  const db = await setup();
  await assert.rejects(
    proposeChanges(ctxFor(db), { actions: [{ action: "update_task", task: "tk_seed06", title: "New" }] }, DEPS),
    /This task is Completed\. Set its status to Not started or In progress before editing it\./,
  );
  await assert.rejects(
    proposeChanges(ctxFor(db), { actions: [{ action: "update_task", task: "tk_seed06", blockedReason: "Because" }] }, DEPS),
    /Blocked status only/,
  );
  const { id } = await proposeText(db, [{ action: "update_task", task: "tk_seed06", status: "in_progress", title: "Send Alex the pack again" }]);
  await applyChanges(ctxFor(db, "apply_changes"), id, DEPS);
  const reopened = await stored(db, "tk_seed06");
  assert.deepEqual([reopened.status, reopened.done_at, reopened.title], ["in_progress", null, "Send Alex the pack again"]);
});

test("archiving applies, completing with an edit and subTasks complete applies, and list_tasks shows archived", async () => {
  const db = await setup();
  const archived = await proposeText(db, [{ action: "update_task", task: "tk_seed02", status: "archived" }]);
  await applyChanges(ctxFor(db, "apply_changes"), archived.id, DEPS);
  const row = await stored(db, "tk_seed02");
  assert.deepEqual([row.status, row.done_at === null], ["archived", false]);
  const ids = async (status: "archived" | "open") => (await listTaskItems(db, { status, limit: 100 }, DEFAULT_TZ)).map((item) => item.id);
  assert.ok((await ids("archived")).includes("tk_seed02"));
  assert.ok(!(await ids("open")).includes("tk_seed02"));

  const both = await proposeText(db, [{ action: "update_task", task: "tk_par", status: "completed", subTasks: "complete", description: "All done." }]);
  await applyChanges(ctxFor(db, "apply_changes"), both.id, DEPS);
  assert.deepEqual([(await stored(db, "tk_par")).status, (await stored(db, "tk_par")).description], ["completed", "All done."]);
  assert.equal((await stored(db, "tk_kid")).status, "completed");
});

test("a reason alone changes the reason of a Blocked task, and is refused on another status", async () => {
  const db = await setup();
  db.exec("UPDATE tasks SET status = 'blocked', blocked_reason = 'Old reason' WHERE id = 'tk_seed02'");
  const { id } = await proposeText(db, [{ action: "update_task", task: "tk_seed02", blockedReason: "New reason" }]);
  await applyChanges(ctxFor(db, "apply_changes"), id, DEPS);
  assert.equal((await stored(db, "tk_seed02")).blocked_reason, "New reason");
  await assert.rejects(
    proposeChanges(ctxFor(db), { actions: [{ action: "update_task", task: "tk_seed01", blockedReason: "x" }] }, DEPS),
    /Blocked status only/,
  );
});

test("nothing to change, and no change field at all, are plain refusals", async () => {
  const db = await setup();
  await assert.rejects(proposeChanges(ctxFor(db), { actions: [{ action: "update_task", task: "tk_seed02" }] }, DEPS), /Say what to change/);
  await assert.rejects(
    proposeChanges(ctxFor(db), { actions: [{ action: "update_task", task: "tk_seed02", status: "not_started" }] }, DEPS),
    /Nothing to change/,
  );
});

test("a task with open sub-tasks asks before it is completed or archived", async () => {
  const db = await setup();
  await assert.rejects(
    proposeChanges(ctxFor(db), { actions: [{ action: "update_task", task: "tk_par", status: "completed" }] }, DEPS),
    /has 1 open sub-task\. Send subTasks "complete"/,
  );
  await assert.rejects(
    proposeChanges(ctxFor(db), { actions: [{ action: "update_task", task: "tk_par", status: "archived" }] }, DEPS),
    /Archive or finish them first/,
  );
});

test("list_tasks filters by status, and items carry the status and, only when Blocked, the reason", async () => {
  const db = await setup();
  db.exec("UPDATE tasks SET status = 'blocked', blocked_reason = 'Waiting on the quote' WHERE id = 'tk_seed02'");
  const ids = async (status?: "open" | "done" | "blocked" | "completed" | "not_started") =>
    (await listTaskItems(db, { status, limit: 100 }, DEFAULT_TZ)).map((item) => item.id);
  assert.ok((await ids()).includes("tk_seed02"), "open includes Blocked");
  assert.deepEqual(await ids("blocked"), ["tk_seed02"]);
  assert.ok(!(await ids("not_started")).includes("tk_seed02"));
  assert.deepEqual(await ids("done"), await ids("completed"));
  assert.ok((await ids("completed")).includes("tk_seed06"));
  const items = await listTaskItems(db, { limit: 100 }, DEFAULT_TZ);
  const casey = items.find((item) => item.id === "tk_seed02");
  assert.deepEqual([casey?.status, casey?.blockedReason], ["blocked", "Waiting on the quote"]);
  const plain = items.find((item) => item.id === "tk_seed01");
  assert.equal(plain?.status, "not_started");
  assert.equal("blockedReason" in (plain ?? {}), false);
});
