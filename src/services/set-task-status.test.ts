// setTaskStatus: every transition, its refusals, and that Undo puts back status, done_at and the reason exactly.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import type { Db } from "../db/db.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import { setTaskStatus } from "./set-task-status.ts";
import { addTask, updateTask } from "./tasks.ts";
import { undoChange } from "./undo.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const ctxFor = (db: Db, tool = "set_task_status"): Ctx => ({ db, now: NOW, actor: "owner", tool });
const stored = async (db: Db, id: string) =>
  ({ ...(await db.prepare("SELECT status, done_at, blocked_reason, due_at, snoozed_until FROM tasks WHERE id = ?").bind(id).first()) });

async function setup() {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  const id = (await addTask(ctxFor(db, "add_task"), { contactId: "ct_seed01", title: "Call back", dueAt: "2026-11-25T17:00:00.000Z" })).taskId;
  db.exec(`UPDATE tasks SET snoozed_until = '2026-11-22T17:00:00.000Z' WHERE id = '${id}'`);
  return { db, id };
}

/** Sets the status, then checks Undo restores the row exactly. */
async function setAndUndo(db: Db, id: string, input: Parameters<typeof setTaskStatus>[2]) {
  const before = await stored(db, id);
  const result = await setTaskStatus(ctxFor(db), id, input);
  const after = await stored(db, id);
  await undoChange(ctxFor(db, "undo_change"), result.changeId);
  assert.deepEqual(await stored(db, id), before);
  await setTaskStatus(ctxFor(db), id, input);
  assert.deepEqual(await stored(db, id), after);
  return { result, after };
}

test("Not started to In progress; due date and snooze stay; undo restores it", async () => {
  const { db, id } = await setup();
  const { result, after } = await setAndUndo(db, id, { status: "in_progress" });
  assert.equal(after.status, "in_progress");
  assert.equal(after.due_at, "2026-11-25T17:00:00.000Z");
  assert.equal(after.snoozed_until, "2026-11-22T17:00:00.000Z");
  assert.match(result.summary, /^Set task "Call back" for .+ to In progress \(change chg_/);
  assert.equal(result.taskId, id);
});

test("Blocked takes a reason, a reason-only change is allowed, leaving Blocked clears it", async () => {
  const { db, id } = await setup();
  const { result } = await setAndUndo(db, id, { status: "blocked", blockedReason: "waiting on the quote" });
  assert.match(result.summary, /to Blocked, with a reason \(change chg_/);
  assert.doesNotMatch(result.summary, /waiting on the quote/);
  assert.deepEqual(await stored(db, id), { status: "blocked", done_at: null, blocked_reason: "waiting on the quote", due_at: "2026-11-25T17:00:00.000Z", snoozed_until: "2026-11-22T17:00:00.000Z" });
  const changed = await setAndUndo(db, id, { status: "blocked", blockedReason: "waiting on the owner" });
  assert.equal(changed.after.blocked_reason, "waiting on the owner");
  assert.match(changed.result.summary, /^Updated task "Call back" for Pat Example: blocked reason changed \(change chg_/);
  const cleared = await setAndUndo(db, id, { status: "blocked", blockedReason: null });
  assert.match(cleared.result.summary, /: blocked reason cleared \(change chg_/);
  assert.equal(cleared.after.blocked_reason, null);
  await setTaskStatus(ctxFor(db), id, { status: "blocked", blockedReason: "again" });
  const left = await setAndUndo(db, id, { status: "in_progress" });
  assert.equal(left.after.blocked_reason, null);
  await setTaskStatus(ctxFor(db), id, { status: "blocked" });
  assert.equal((await stored(db, id)).blocked_reason, null);
});

test("a long reason is cut in the summary only", async () => {
  const { db, id } = await setup();
  const result = await setTaskStatus(ctxFor(db), id, { status: "blocked", blockedReason: "x".repeat(200) });
  assert.ok(result.summary.length < 200, result.summary);
  assert.equal(String((await stored(db, id)).blocked_reason).length, 200);
});

test("Archived keeps due date and snooze, and reopens to an open status with done_at cleared", async () => {
  const { db, id } = await setup();
  const archived = await setAndUndo(db, id, { status: "archived" });
  assert.equal(archived.after.status, "archived");
  assert.equal(archived.after.done_at, NOW.toISOString());
  assert.equal(archived.after.due_at, "2026-11-25T17:00:00.000Z");
  assert.equal(archived.after.snoozed_until, "2026-11-22T17:00:00.000Z");
  const reopened = await setAndUndo(db, id, { status: "not_started" });
  assert.deepEqual([reopened.after.status, reopened.after.done_at, reopened.after.due_at], ["not_started", null, "2026-11-25T17:00:00.000Z"]);
});

test("Completed matches completeTask, and a completed task reopens", async () => {
  const { db, id } = await setup();
  const done = await setAndUndo(db, id, { status: "completed" });
  assert.deepEqual([done.after.status, done.after.done_at], ["completed", NOW.toISOString()]);
  assert.match(done.result.summary, /^Completed task "Call back"/);
  const reopened = await setAndUndo(db, id, { status: "in_progress" });
  assert.deepEqual([reopened.after.status, reopened.after.done_at], ["in_progress", null]);
  await setTaskStatus(ctxFor(db), id, { status: "archived" });
  const fromArchived = await setAndUndo(db, id, { status: "completed" });
  assert.equal(fromArchived.after.status, "completed");
});

test("open sub-tasks: Completed asks, Archived refuses, and subTasks complete finishes them", async () => {
  const { db } = await setup();
  db.exec("UPDATE settings SET projects = 1; INSERT INTO projects (id, name, contact_id, status_key) VALUES ('pj_a', 'Retrofit', 'ct_seed01', 'active')");
  const parent = (await addTask(ctxFor(db, "add_task"), { project: "pj_a", title: "Parent" })).taskId;
  const kid = (await addTask(ctxFor(db, "add_task"), { parent, title: "Kid" })).taskId;
  await assert.rejects(setTaskStatus(ctxFor(db), parent, { status: "completed" }), /has 1 open sub-task\. Send subTasks "complete"/);
  await assert.rejects(setTaskStatus(ctxFor(db), parent, { status: "archived" }), /has 1 open sub-task\. Archive or finish them first\.$/);
  const finished = await setTaskStatus(ctxFor(db), parent, { status: "completed", subTasks: "complete" });
  assert.equal((await stored(db, kid)).status, "completed");
  await undoChange(ctxFor(db, "undo_change"), finished.changeId);
  assert.equal((await stored(db, kid)).status, "not_started");
  assert.equal((await stored(db, parent)).status, "not_started");
  await setTaskStatus(ctxFor(db), parent, { status: "completed", subTasks: "leave" });
  assert.equal((await stored(db, kid)).status, "not_started");
});

test("refusals: same status, a reason with another status, an unknown task, an already completed task", async () => {
  const { db, id } = await setup();
  await assert.rejects(setTaskStatus(ctxFor(db), id, { status: "not_started" }), /^UserError: Nothing to change on task "Call back" for Pat Example: it is already Not started\.$/);
  await assert.rejects(setTaskStatus(ctxFor(db), id, { status: "in_progress", blockedReason: "x" }), /Blocked status only/);
  await assert.rejects(setTaskStatus(ctxFor(db), "tk_nope", { status: "blocked" }), /No task "tk_nope"/);
  await setTaskStatus(ctxFor(db), id, { status: "blocked", blockedReason: "same" });
  await assert.rejects(setTaskStatus(ctxFor(db), id, { status: "blocked", blockedReason: "same" }), /already Blocked/);
  await assert.rejects(setTaskStatus(ctxFor(db), id, { status: "blocked" }), /already Blocked/);
  await setTaskStatus(ctxFor(db), id, { status: "completed" });
  await assert.rejects(setTaskStatus(ctxFor(db), id, { status: "completed" }), /already done/);
});

test("editing a closed task says which status it has and how to reopen it", async () => {
  const { db, id } = await setup();
  await setTaskStatus(ctxFor(db), id, { status: "archived" });
  await assert.rejects(
    updateTask(ctxFor(db, "update_task"), id, { title: "New" }),
    /^UserError: This task is Archived\. Set its status to Not started or In progress before editing it\.$/,
  );
});
