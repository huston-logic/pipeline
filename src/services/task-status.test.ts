// taskStatusPatch (the one writer of status, done_at and blocked_reason), taskStatusOf, undo of a snapshot from before
// migration 0030, and the readers that mean "done" (Completed only).
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import type { Db, TaskRow } from "../db/db.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { isTaskStatus, TASK_STATUS_LABELS, TASK_STATUSES, taskStatusOf } from "../db/task-status.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import { listTaskItems } from "./read.ts";
import { addTask, completeTask } from "./tasks.ts";
import { taskStatusPatch } from "./task-status.ts";
import { undoChange } from "./undo.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const EARLIER = "2026-11-10T09:00:00.000Z";
const ctxFor = (db: Db, tool: string): Ctx => ({ db, now: NOW, actor: "owner", tool });
const task = (extra: Partial<TaskRow> = {}): TaskRow => ({
  id: "tk_a",
  deal_id: null,
  contact_id: null,
  title: "Call back",
  due_at: null,
  done_at: null,
  status: "not_started",
  blocked_reason: null,
  snoozed_until: null,
  source: "owner",
  untrusted_fields: "[]",
  version: 1,
  created_at: EARLIER,
  updated_at: EARLIER,
  ...extra,
});

test("the five statuses are fixed, in order, with fixed labels", () => {
  assert.deepEqual([...TASK_STATUSES], ["not_started", "in_progress", "blocked", "archived", "completed"]);
  assert.deepEqual(
    TASK_STATUSES.map((status) => TASK_STATUS_LABELS[status]),
    ["Not started", "In progress", "Blocked", "Archived", "Completed"],
  );
  assert.equal(isTaskStatus("blocked"), true);
  assert.equal(isTaskStatus("done"), false);
});

test("taskStatusOf reads the stored status, or derives one from done_at for a row with none", () => {
  assert.equal(taskStatusOf({ status: "archived", done_at: EARLIER }), "archived");
  assert.equal(taskStatusOf({ status: "in_progress", done_at: null }), "in_progress");
  assert.equal(taskStatusOf({ done_at: null }), "not_started");
  assert.equal(taskStatusOf({ done_at: EARLIER }), "completed");
  assert.equal(taskStatusOf({ status: "bogus", done_at: EARLIER }), "completed");
});

test("a closed status sets done_at to now, and keeps the done_at of a task that is already closed", () => {
  assert.deepEqual(taskStatusPatch(task(), "completed", undefined, NOW), { status: "completed", done_at: NOW.toISOString(), blocked_reason: null });
  assert.deepEqual(taskStatusPatch(null, "archived", undefined, NOW), { status: "archived", done_at: NOW.toISOString(), blocked_reason: null });
  const closed = task({ status: "completed", done_at: EARLIER });
  assert.deepEqual(taskStatusPatch(closed, "archived", undefined, NOW), { status: "archived", done_at: EARLIER, blocked_reason: null });
});

test("an open status clears done_at", () => {
  const closed = task({ status: "completed", done_at: EARLIER });
  for (const status of ["not_started", "in_progress"] as const) {
    assert.deepEqual(taskStatusPatch(closed, status, undefined, NOW), { status, done_at: null, blocked_reason: null });
  }
});

test("a blocked reason goes with Blocked only, one line of 1 to 500 characters", () => {
  assert.deepEqual(taskStatusPatch(task(), "blocked", "  Waiting on a quote ", NOW), { status: "blocked", done_at: null, blocked_reason: "Waiting on a quote" });
  assert.deepEqual(taskStatusPatch(task(), "blocked", undefined, NOW).blocked_reason, null);
  assert.deepEqual(taskStatusPatch(task(), "blocked", "   ", NOW).blocked_reason, null);
  assert.throws(() => taskStatusPatch(task(), "in_progress", "Waiting", NOW), /^UserError: A blocked reason goes with the Blocked status only\.$/);
  assert.throws(() => taskStatusPatch(task(), "blocked", "one\ntwo", NOW), /one line/);
  assert.throws(() => taskStatusPatch(task(), "blocked", "x".repeat(501), NOW), /Keep the reason to 500 characters or fewer/);
  assert.equal(taskStatusPatch(task(), "blocked", "x".repeat(500), NOW).blocked_reason?.length, 500);
});

test("leaving Blocked clears the reason; staying Blocked without a new reason keeps it, and null clears it", () => {
  const blocked = task({ status: "blocked", blocked_reason: "Waiting on a quote" });
  assert.equal(taskStatusPatch(blocked, "in_progress", undefined, NOW).blocked_reason, null);
  assert.equal(taskStatusPatch(blocked, "completed", undefined, NOW).blocked_reason, null);
  assert.equal(taskStatusPatch(blocked, "blocked", undefined, NOW).blocked_reason, "Waiting on a quote");
  assert.equal(taskStatusPatch(blocked, "blocked", null, NOW).blocked_reason, null);
  assert.equal(taskStatusPatch(blocked, "blocked", "Waiting on the owner", NOW).blocked_reason, "Waiting on the owner");
});

async function seeded() {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  return db;
}

const stored = (db: Db, id: string) => db.prepare("SELECT status, done_at, blocked_reason FROM tasks WHERE id = ?").bind(id).first();

test("addTask and completeTask write the status with done_at, and the audit snapshots carry it", async () => {
  const db = await seeded();
  const added = await addTask(ctxFor(db, "add_task"), { title: "Order cards" });
  assert.deepEqual({ ...(await stored(db, added.taskId)) }, { status: "not_started", done_at: null, blocked_reason: null });
  const done = await completeTask(ctxFor(db, "complete_task"), added.taskId);
  assert.deepEqual({ ...(await stored(db, added.taskId)) }, { status: "completed", done_at: NOW.toISOString(), blocked_reason: null });
  const audit = await db.prepare("SELECT after_json FROM audit_log WHERE id = ?").bind(done.changeId).first<string>("after_json");
  assert.match(String(audit), /"status":"completed"/);
});

async function auditWithoutStatus(db: Db, changeId: string) {
  // Rewrite a change's snapshots as migration 0029's code would have stored them: no status columns.
  const row = await db.prepare("SELECT before_json, after_json FROM audit_log WHERE id = ?").bind(changeId).first<{ before_json: string; after_json: string }>();
  const strip = (json: string) => {
    const snapshot = JSON.parse(json) as Record<string, Record<string, unknown> | null>;
    for (const value of Object.values(snapshot)) if (value) { delete value.status; delete value.blocked_reason; }
    return JSON.stringify(snapshot);
  };
  await db.prepare("UPDATE audit_log SET before_json = ?, after_json = ? WHERE id = ?").bind(strip(row?.before_json ?? "{}"), strip(row?.after_json ?? "{}"), changeId).run();
}

test("undoing a completion from a snapshot with no status puts back Not started, with done_at null", async () => {
  const db = await seeded();
  const added = await addTask(ctxFor(db, "add_task"), { title: "Order cards" });
  const done = await completeTask(ctxFor(db, "complete_task"), added.taskId);
  await auditWithoutStatus(db, done.changeId);
  await undoChange(ctxFor(db, "undo_change"), done.changeId);
  assert.deepEqual({ ...(await stored(db, added.taskId)) }, { status: "not_started", done_at: null, blocked_reason: null });
});

test("undoing a change that wrote a task again, from a snapshot with no status, derives the status from done_at", async () => {
  const db = await seeded();
  const added = await addTask(ctxFor(db, "add_task"), { title: "Order cards" });
  const done = await completeTask(ctxFor(db, "complete_task"), added.taskId);
  // A change that removed the task: its before is the done row as an old snapshot, its after is gone.
  const before = JSON.stringify({ [`tasks:${added.taskId}`]: { id: added.taskId, deal_id: null, contact_id: null, title: "Order cards", due_at: null, done_at: NOW.toISOString(), snoozed_until: null, source: "owner", untrusted_fields: "[]", version: 2, created_at: NOW.toISOString(), updated_at: NOW.toISOString() } });
  await db.exec(`DELETE FROM tasks WHERE id = '${added.taskId}'`);
  await db
    .prepare("UPDATE audit_log SET before_json = ?, after_json = ?, target_table = 'tasks', target_id = ?, undone_at = NULL WHERE id = ?")
    .bind(before, JSON.stringify({ [`tasks:${added.taskId}`]: null }), added.taskId, done.changeId)
    .run();
  await undoChange(ctxFor(db, "undo_change"), done.changeId);
  assert.deepEqual({ ...(await stored(db, added.taskId)) }, { status: "completed", done_at: NOW.toISOString(), blocked_reason: null });
});

test("Done readers mean Completed: an archived sub-task counts as neither open nor done, and a done list leaves it out", async () => {
  const db = await seeded();
  db.exec(
    "UPDATE settings SET projects = 1; INSERT INTO projects (id, name, contact_id, status_key) VALUES ('pj_a', 'Retrofit', 'ct_seed01', 'active')",
  );
  const parent = (await addTask(ctxFor(db, "add_task"), { project: "pj_a", title: "Parent" })).taskId;
  await addTask(ctxFor(db, "add_task"), { parent, title: "Open kid" });
  const finished = (await addTask(ctxFor(db, "add_task"), { parent, title: "Done kid" })).taskId;
  const shelved = (await addTask(ctxFor(db, "add_task"), { parent, title: "Shelved kid" })).taskId;
  await completeTask(ctxFor(db, "complete_task"), finished);
  db.exec(`UPDATE tasks SET status = 'archived', done_at = '${NOW.toISOString()}' WHERE id = '${shelved}'`);
  const [item] = (await listTaskItems(db, { status: "open", project: "pj_a" }, DEFAULT_TZ)).filter((found) => found.id === parent);
  assert.deepEqual(item?.subTasks, { open: 1, done: 1 });
  const done = await listTaskItems(db, { status: "done", project: "pj_a" }, DEFAULT_TZ);
  assert.deepEqual(done.map((found) => found.id), [finished]);
});
