// A task's status on the board (run 15 A4): POST /tasks/<id>/status is set_task_status as the owner, the form is in the
// row's actions, and a row shows In progress or Blocked (with its reason) beside the title.
import assert from "node:assert/strict";
import { test } from "node:test";
import { auditCount, auditOf, changeIdOf, devEnv, load, post, seededDb } from "../../tests/helpers/board.ts";
import type { TaskRow } from "../db/db.ts";
import type { SqliteD1 } from "../db/sqlite-d1.ts";
import { addTask } from "../services/tasks.ts";

const task = (db: SqliteD1, id: string) => db.prepare("SELECT * FROM tasks WHERE id = ?").bind(id).first<TaskRow>();
const actions = async (env: ReturnType<typeof devEnv>, id: string) => (await load(env, `/tasks/${id}/actions?tree=0&back=%2F`)).body;

test("the status route sets each status as the owner under set_task_status, one change each", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  for (const status of ["in_progress", "not_started", "archived"]) {
    const before = await auditCount(db);
    const { res, location } = await post(env, "/tasks/tk_seed02/status", { status, return_to: "/" });
    assert.equal(res.status, 303, status);
    assert.equal(await auditCount(db), before + 1);
    const audit = await auditOf(db, changeIdOf(location));
    assert.deepEqual([audit?.actor, audit?.tool], ["owner", "set_task_status"]);
    assert.equal((await task(db, "tk_seed02"))?.status, status);
  }
});

test("a blocked reason is sent only with Blocked; an empty one is no reason; another status drops an old one", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  await post(env, "/tasks/tk_seed02/status", { status: "in_progress", blocked_reason: "Stale text", return_to: "/" });
  assert.equal((await task(db, "tk_seed02"))?.blocked_reason ?? null, null, "not sent without Blocked");
  const blocked = await post(env, "/tasks/tk_seed02/status", { status: "blocked", blocked_reason: "Waiting on the permit", return_to: "/" });
  assert.equal(blocked.res.status, 303);
  assert.equal((await task(db, "tk_seed02"))?.blocked_reason, "Waiting on the permit");
  await post(env, "/tasks/tk_seed02/status", { status: "blocked", blocked_reason: "", return_to: "/" });
  const cleared = await task(db, "tk_seed02");
  assert.deepEqual([cleared?.status, cleared?.blocked_reason ?? null], ["blocked", null]);
  await post(env, "/tasks/tk_seed02/status", { status: "blocked", blocked_reason: "Again", return_to: "/" });
  await post(env, "/tasks/tk_seed02/status", { status: "in_progress", blocked_reason: "Again", return_to: "/" });
  assert.equal((await task(db, "tk_seed02"))?.blocked_reason ?? null, null);
});

test("a status that is not one of the five is a 422 with the form kept and nothing written", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  const before = await auditCount(db);
  const bad = await post(env, "/tasks/tk_seed02/status", { status: "sleeping", blocked_reason: "Kept words", return_to: "/" });
  assert.equal(bad.res.status, 422);
  assert.match(bad.body, /<h1>The status wasn&#39;t set<\/h1>/);
  assert.match(bad.body, /Choose one of the five statuses\./);
  assert.match(bad.body, /value="Kept words"/);
  assert.match(bad.body, /data-panel-body/);
  assert.equal(await auditCount(db), before);
  const same = await post(env, "/tasks/tk_seed02/status", { status: "not_started", return_to: "/" });
  assert.equal(same.res.status, 422, "the service refuses a status it already has");
});

test("reopening a closed task on an archived deal is a 422 and writes nothing", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  await db.prepare("UPDATE tasks SET status = 'completed', done_at = '2026-11-18T10:00:00.000Z' WHERE id = 'tk_seed02'").run();
  await db.prepare("UPDATE deals SET archived = 1 WHERE id = (SELECT deal_id FROM tasks WHERE id = 'tk_seed02')").run();
  const before = await auditCount(db);
  const refused = await post(env, "/tasks/tk_seed02/status", { status: "in_progress", return_to: "/" });
  assert.equal(refused.res.status, 422);
  assert.match(refused.body, /is on an archived deal\. Bring the deal back first\./);
  assert.equal(await auditCount(db), before);
});

test("completing a task with open sub-tasks asks first, then does what the owner chose", async () => {
  const db = await seededDb();
  db.exec("UPDATE settings SET projects = 1");
  db.exec(`INSERT INTO projects (id, name, contact_id, status_key, created_at, updated_at) VALUES
    ('pj_retro', 'Retrofit', 'ct_seed01', 'active', '2026-11-10T00:00:00.000Z', '2026-11-10T00:00:00.000Z')`);
  const ctx = { db, now: new Date(), actor: "owner" as const, tool: "add_task" };
  const parent = (await addTask(ctx, { project: "pj_retro", title: "Order anchors" })).taskId;
  const child = (await addTask(ctx, { project: "pj_retro", title: "Measure", parent })).taskId;
  const env = devEnv(db);
  const asked = await post(env, `/tasks/${parent}/status`, { status: "completed", return_to: "/" });
  assert.equal(asked.res.status, 200);
  assert.match(asked.body, /Complete its sub-tasks too\?/);
  assert.match(asked.body, new RegExp(`action="/tasks/${parent}/status"`));
  assert.equal((await task(db, parent))?.status, "not_started");
  const done = await post(env, `/tasks/${parent}/status`, { status: "completed", subtasks: "complete", return_to: "/" });
  assert.equal(done.res.status, 303);
  assert.equal((await task(db, parent))?.status, "completed");
  assert.equal((await task(db, child))?.status, "completed");
});

test("the route needs the sign-in's usual guards and a real task", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  assert.equal((await post(env, "/tasks/tk_seed01/status", { status: "blocked" }, { origin: "https://evil.example" })).res.status, 403);
  const page = await load(env, "/pipeline");
  assert.equal((await post(env, "/tasks/tk_seed01/status", { status: "blocked", csrf: "" }, { cookie: page.cookie, token: "" })).res.status, 403);
  for (const path of ["/tasks/tk_nothing0000/status", "/tasks/bad/status"]) {
    assert.equal((await post(env, path, { status: "blocked" })).res.status, 404, path);
  }
});

test("the row's actions hold a labelled Status select, the Blocked reason with its hint, and Set status", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  let body = await actions(env, "tk_seed02");
  assert.match(body, /<label for="status-tk_seed02">Status<span class="visually-hidden">: [^<]+<\/span><\/label>/);
  const labels = [...body.matchAll(/<option value="(\w+)"[^>]*>([^<]*)<\/option>/g)].filter((m) => ["not_started", "in_progress", "blocked", "archived", "completed"].includes(m[1] ?? ""));
  assert.deepEqual(labels.map((m) => m[2]), ["Not started", "In progress", "Blocked", "Archived", "Completed"]);
  assert.match(body, /<option value="not_started" selected>/);
  assert.match(body, /<label for="status-tk_seed02-reason">Blocked reason<span class="visually-hidden">: [^<]+<\/span><\/label>/);
  assert.match(body, /maxlength="500"/);
  assert.match(body, /id="status-tk_seed02-reason"[^>]*aria-describedby="status-tk_seed02-reason-hint"/);
  assert.match(body, /id="status-tk_seed02-reason-hint">Only for Blocked\.<\/p>/);
  assert.match(body, /Set status<span class="visually-hidden">/);
  assert.match(body, /action="\/tasks\/tk_seed02\/status"[^>]* data-live/);
  await post(env, "/tasks/tk_seed02/status", { status: "blocked", blocked_reason: "Waiting <b>on</b> the permit", return_to: "/" });
  body = await actions(env, "tk_seed02");
  assert.match(body, /<option value="blocked" selected>/);
  assert.match(body, /value="Waiting &lt;b&gt;on&lt;\/b&gt; the permit"/);
});

test("a row shows In progress, or Blocked with its reason as escaped text, and nothing for Not started", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  const row = (body: string) => /<li class="task-row[^"]*" data-task-row id="t-tk_seed02">([^]*?)<\/li>/.exec(body)?.[1] ?? "";
  const summary = (body: string) => /<summary>([^]*?)<\/summary>/.exec(row(body))?.[1] ?? "";
  assert.doesNotMatch(row((await load(env, "/")).body), /task-status-tag/);
  await post(env, "/tasks/tk_seed02/status", { status: "in_progress", return_to: "/" });
  assert.match(row((await load(env, "/")).body), /<span class="tag task-status-tag">In progress<\/span>/);
  await post(env, "/tasks/tk_seed02/status", { status: "blocked", blocked_reason: "Waiting <b>on</b> the permit", return_to: "/" });
  const body = (await load(env, "/")).body;
  assert.match(summary(body), /<span class="task-head"><span class="task-title">[^<]*<\/span><span class="tag task-status-tag">Blocked<\/span><\/span>/, "the tag is beside the clamped title, not inside it");
  assert.doesNotMatch(summary(body), /task-reason/, "the reason is not in the summary");
  assert.match(row(body), /<p class="task-note">Blocked reason: <span class="task-reason">Waiting &lt;b&gt;on&lt;\/b&gt; the permit<\/span><\/p>/);
});

test("a refused status names its own field: the select for a bad status, the reason for one that is too long", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  const bad = await post(env, "/tasks/tk_seed02/status", { status: "sleeping", return_to: "/" });
  assert.match(bad.body, /<a href="#status-tk_seed02">Choose one of the five statuses\./);
  assert.match(bad.body, /id="status-tk_seed02"[^>]*aria-invalid="true"/);
  assert.doesNotMatch(bad.body, /id="status-tk_seed02-reason"[^>]*aria-invalid/);
  const long = await post(env, "/tasks/tk_seed02/status", { status: "blocked", blocked_reason: "x".repeat(501), return_to: "/" });
  assert.equal(long.res.status, 422);
  assert.match(long.body, /<a href="#status-tk_seed02-reason">Keep the reason to 500 characters or fewer\./);
  assert.match(long.body, /id="status-tk_seed02-reason"[^>]*aria-invalid="true"/);
  assert.doesNotMatch(long.body, /id="status-tk_seed02"[^>]*aria-invalid/);
  assert.match(long.body, /status-tk_seed02-reason-error/);
  const lines = await post(env, "/tasks/tk_seed02/status", { status: "blocked", blocked_reason: "one\ntwo", return_to: "/" });
  assert.equal(lines.res.status, 422);
  assert.match(lines.body, /<a href="#status-tk_seed02-reason">A blocked reason is one line\./);
  assert.match(lines.body, /id="status-tk_seed02-reason"[^>]*aria-invalid="true"/);
  assert.doesNotMatch(lines.body, /id="status-tk_seed02"[^>]*aria-invalid/);
});

test("a reason of 500 emoji is accepted: the service counts characters, not code units", async () => {
  const db = await seededDb();
  const env = devEnv(db);
  const ok = await post(env, "/tasks/tk_seed02/status", { status: "blocked", blocked_reason: "\u{1F600}".repeat(500), return_to: "/" });
  assert.equal(ok.res.status, 303);
  assert.equal([...((await task(db, "tk_seed02"))?.blocked_reason ?? "")].length, 500);
});
