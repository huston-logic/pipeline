// The task status invariant (migration 0030): a task is closed (Completed or Archived) exactly when it has a done_at, and a
// blocked reason exists only while it is Blocked. taskStatusPatch is the only code that sets the three columns, so a
// source scan finds any writer that does it by hand, and a behavioural check runs the services that create or close tasks.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import type { Db } from "../db/db.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { CLOSED_TASK_STATUSES } from "../db/task-status.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import { addTask, completeTask } from "./tasks.ts";
import { undoChange } from "./undo.ts";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const NOW = new Date("2026-11-19T18:00:00.000Z");
const ctxFor = (db: Db, tool: string): Ctx => ({ db, now: NOW, actor: "owner", tool });

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) && entry.name !== "worker-configuration.d.ts" ? [path] : [];
  });
}

/** Files that mention a task column this rule covers without writing one, and why. Paths are relative to src/. */
const NOT_WRITERS: Record<string, string> = {
  "db/db.ts": "the TaskRow type",
  "db/task-status.ts": "the status keys and the reader of a row's status",
  "services/task-status.ts": "taskStatusPatch itself",
  "db/queries.ts": "reads done times; no write",
  "report/load.ts": "the row type of a read; no write",
  "services/describe.ts": "the label of the done_at column",
  "services/proposal-text.ts": "the columns a proposal's list shows",
  "services/read.ts": "the row type a read selects",
  "services/undo.ts": "puts a snapshot's own status back, or derives one for a snapshot from before migration 0030 (taskStatusOf)",
};

test("every source file that writes a task's status, done_at or blocked reason does it through taskStatusPatch", () => {
  const writes = /\b(done_at|blocked_reason)\??\s*:|\bnewId\("tk"\)|\b(UPDATE|INSERT INTO) tasks\b/;
  const offenders = sources(SRC)
    .map((path) => ({ path: relative(SRC, path), text: readFileSync(path, "utf8") }))
    .filter(({ path, text }) => writes.test(text) && !text.includes("taskStatusPatch") && !(path in NOT_WRITERS))
    .map(({ path }) => path);
  assert.deepEqual(offenders, [], "set status, done_at and blocked_reason with taskStatusPatch, or list the file in NOT_WRITERS with a reason");
});

// The blocked reason is always the owner's own text (decision for run 15): only the board and an owner-approved
// update_task write it. No import, intake or rule passes a reason, and no summary or error carries its text.
test("a blocked reason is only ever passed to taskStatusPatch by set-task-status", () => {
  const callers = sources(SRC)
    .map((path) => ({ path: relative(SRC, path), text: readFileSync(path, "utf8") }))
    .filter(({ text }) => /taskStatusPatch\(/.test(text));
  const withReason = callers.filter(({ text }) => [...text.matchAll(/taskStatusPatch\(([^)]*)\)/g)].some((call) => !/^[^,]*,[^,]*,\s*undefined\s*,/.test(call[1] ?? "")));
  assert.deepEqual(
    withReason.map(({ path }) => path).filter((path) => path !== "services/task-status.ts"),
    ["services/set-task-status.ts"],
  );
  const reasonFiles = sources(SRC).filter((path) => /\b(blocked_reason|blockedReason)\b/.test(readFileSync(path, "utf8"))).map((path) => relative(SRC, path));
  const intake = reasonFiles.filter((path) => /^(import|http|email|campaigns)\//.test(path) || /intake|rules\.ts$|^report\//.test(path));
  assert.deepEqual(intake, [], "import, intake, rules and email never touch the blocked reason");
});

test("every allow-listed file exists", () => {
  const all = new Set(sources(SRC).map((path) => relative(SRC, path)));
  for (const path of Object.keys(NOT_WRITERS)) assert.ok(all.has(path), path);
});

const bad = (db: Db) =>
  db
    .prepare(
      `SELECT id, status, done_at, blocked_reason FROM tasks
       WHERE (status IN (${CLOSED_TASK_STATUSES.map((status) => `'${status}'`).join(", ")})) <> (done_at IS NOT NULL)
          OR (status <> 'blocked' AND blocked_reason IS NOT NULL)`,
    )
    .all();

test("tasks that are added, completed and undone keep status, done_at and blocked_reason in step", async () => {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  assert.deepEqual((await bad(db)).results, [], "the fixture seed");
  const added = await addTask(ctxFor(db, "add_task"), { title: "Order cards" });
  assert.deepEqual((await bad(db)).results, [], "after add_task");
  const done = await completeTask(ctxFor(db, "complete_task"), added.taskId);
  assert.deepEqual((await bad(db)).results, [], "after complete_task");
  const row = await db.prepare("SELECT status, done_at, blocked_reason FROM tasks WHERE id = ?").bind(added.taskId).first();
  assert.deepEqual({ ...row }, { status: "completed", done_at: NOW.toISOString(), blocked_reason: null });
  await undoChange(ctxFor(db, "undo_change"), done.changeId);
  assert.deepEqual((await bad(db)).results, [], "after undoing complete_task");
  const reopened = await db.prepare("SELECT status, done_at FROM tasks WHERE id = ?").bind(added.taskId).first();
  assert.deepEqual({ ...reopened }, { status: "not_started", done_at: null });
});
