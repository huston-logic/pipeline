// A proposed note, task description, time-entry note and blocked reason are shown whole (cleanup item C6), line breaks kept,
// in the text list, the structured items and the stored text the board reads back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { WORK_TYPES_SQL } from "../../tests/helpers/time-seed.ts";
import type { Db } from "../db/db.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import type { RecordAction } from "./proposal-actions.ts";
import { shownLines } from "./proposal-text.ts";
import { applyChanges, proposeChanges } from "./proposals.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const DEPS = { extraOwnerEmails: [] };
const ctxFor = (db: Db): Ctx => ({ db, now: NOW, actor: "ai", tool: "propose_changes" });

const LONG = `${"Pat asked about the spring schedule and the booking page. ".repeat(12)}End.`;
const REASON = LONG.slice(0, 480).trim();
const BROKEN = `First line ${"x".repeat(300)}\n\n- looks like an item\nLast line ${"y".repeat(300)}`;

async function setup(): Promise<Db> {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec(`UPDATE settings SET time_tracking = 1; ${WORK_TYPES_SQL}`);
  return db;
}

async function propose(db: Db, actions: RecordAction[]) {
  const answer = await proposeChanges(ctxFor(db), { actions }, DEPS);
  assert.equal(answer.kind, "proposal", JSON.stringify(answer));
  return answer.kind === "proposal" ? answer : assert.fail();
}

test("a 600-character note shows whole in the text, the items and the stored list", async () => {
  assert.ok(LONG.length > 600);
  const db = await setup();
  const answer = await propose(db, [{ action: "log_activity", deal: "Pat", type: "note", summary: LONG }]);
  assert.ok(answer.text.includes(LONG));
  assert.ok(JSON.stringify(answer.list).includes(LONG));
  assert.doesNotMatch(answer.text, /…/);
  const stored = await db.prepare("SELECT text FROM proposals WHERE id = ?").bind(answer.id).first<{ text: string }>();
  assert.ok(shownLines(stored?.text ?? "").some((line) => line.text.includes(LONG)));
});

test("a task description keeps its line breaks, and the board's reading of the stored text joins them again", async () => {
  const db = await setup();
  const answer = await propose(db, [{ action: "add_task", contact: "Pat", title: "Send the pack", description: BROKEN }]);
  assert.doesNotMatch(answer.text, /…/);
  assert.ok(JSON.stringify(answer.list).includes(JSON.stringify(BROKEN).slice(1, -1)), "items keep the breaks as stored");
  const lines = shownLines(answer.text);
  const shown = lines.find((line) => line.text.includes("First line"));
  assert.ok(shown?.text.includes(BROKEN), "one line holding the whole description");
  assert.equal(lines.filter((line) => line.text.startsWith("looks like an item")).length, 0, "a broken-off line is never an item");
});

// The stored text is one bound value of at most CHUNK_BYTES (90,000), like the actions, so full text is kept up to that
// cap: the text is about the actions' own size, so the actions' cap is reached first and a longer list is refused plainly.
test("25 tasks with 3,500-character descriptions (89,545-byte text) store and apply; 3,600 is refused plainly", async () => {
  const many = (size: number): RecordAction[] =>
    Array.from({ length: 25 }, (_, i) => ({ action: "add_task", contact: "Pat", title: `Task number ${i}`, description: "d".repeat(size) }));
  const db = await setup();
  const answer = await propose(db, many(3500));
  assert.ok(Buffer.byteLength(answer.text) < 90_000);
  assert.ok(answer.text.includes("d".repeat(3500)));
  const applied = await applyChanges({ ...ctxFor(db), tool: "apply_changes" }, answer.id, DEPS);
  assert.equal(applied.applied, 25);
  await assert.rejects(proposeChanges(ctxFor(db), { actions: many(3600) }, DEPS), /too long to keep/);
});

test("a 100-task plan with 800-character descriptions stores and applies", async () => {
  const db = await setup();
  await db.prepare("UPDATE settings SET projects = 1").run();
  await db.prepare("INSERT INTO projects (id, name, contact_id, status_key) VALUES ('pj_seed01', 'Retrofit', 'ct_seed01', 'active')").run();
  const tasks = Array.from({ length: 100 }, (_, i) => ({ title: `Step ${i + 1}`, description: `${"s".repeat(799)}\n`, ...(i % 10 === 0 ? {} : { under: i - (i % 10) + 1 }) }));
  const answer = await propose(db, [{ action: "add_task_plan", project: "Retrofit", tasks }]);
  assert.ok(Buffer.byteLength(answer.text) < 90_000);
  assert.equal((await applyChanges({ ...ctxFor(db), tool: "apply_changes" }, answer.id, DEPS)).applied, 1);
});

test("a time-entry note and a blocked reason show whole", async () => {
  const db = await setup();
  const answer = await propose(db, [
    { action: "add_time_entry", deal: "Pat", startedAt: "2026-11-19T08:00", minutes: 45, workType: "Design", notes: LONG },
    { action: "update_task", task: "tk_seed02", status: "blocked", blockedReason: REASON },
  ]);
  assert.equal(answer.text.split(LONG).length - 1, 1);
  assert.equal(answer.text.split(REASON).length - 1, 2, "the note holds REASON as its start too");
  assert.doesNotMatch(answer.text, /…/);
});
