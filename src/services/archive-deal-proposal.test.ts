// archive_deal and unarchive_deal inside propose_changes (run 15, C7): the list, apply, undo, and the reads that leave
// an archived deal out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import type { Db, DealRow } from "../db/db.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import { applyChanges, proposeChanges } from "./proposals.ts";
import { getDealBrief, listDealsFiltered, pipelineSummary, stageCounts, whatsDue } from "./read.ts";
import { undoChange } from "./undo.ts";
import { dealsInView } from "./view-read.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const DEPS = { extraOwnerEmails: [] };
const ctxFor = (db: Db, tool: string): Ctx => ({ db, now: NOW, actor: "ai", tool });

async function seeded(more = ""): Promise<Db> {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  if (more !== "") db.exec(more);
  return db;
}

const dealRow = (db: Db, id: string) => db.prepare("SELECT * FROM deals WHERE id = ?").bind(id).first<DealRow>();

async function proposed(db: Db, action: string, deal: string) {
  const answer = await proposeChanges(ctxFor(db, "propose_changes"), { actions: [{ action, deal } as never] }, DEPS);
  assert.equal(answer.kind, "proposal", JSON.stringify(answer));
  return answer.kind === "proposal" ? answer : assert.fail("no proposal");
}

test("an archive_deal action is listed, applied as one change and undone", async () => {
  const db = await seeded("INSERT INTO tasks (id, deal_id, contact_id, title) VALUES ('tk_open1', 'dl_seed01', 'ct_seed01', 'Call Pat back')");
  const answer = await proposed(db, "archive_deal", "dl_seed01");
  assert.match(answer.text, /: archive this deal\n/);
  assert.match(answer.text, /Call Pat back/);
  assert.equal((await dealRow(db, "dl_seed01"))?.archived, 0, "nothing is written by the proposal");

  const result = await applyChanges(ctxFor(db, "apply_changes"), answer.id, DEPS);
  assert.equal(result.applied, 1);
  assert.equal((await dealRow(db, "dl_seed01"))?.archived, 1);
  const task = await db.prepare("SELECT deal_id, contact_id FROM tasks WHERE id = 'tk_open1'").first<{ deal_id: string | null; contact_id: string | null }>();
  assert.deepEqual([task?.deal_id, task?.contact_id], [null, "ct_seed01"]);

  await undoChange(ctxFor(db, "undo_change"), result.changeId);
  assert.equal((await dealRow(db, "dl_seed01"))?.archived, 0);
  assert.equal((await db.prepare("SELECT deal_id FROM tasks WHERE id = 'tk_open1'").first<{ deal_id: string }>())?.deal_id, "dl_seed01");
});

test("an unarchive_deal action brings a deal back, and undo archives it again", async () => {
  // The seed's open tasks on the deal are closed first: an archived deal never keeps an open task (decision 0068).
  const db = await seeded(
    "UPDATE tasks SET status = 'completed', done_at = '2026-11-18T10:00:00.000Z' WHERE deal_id = 'dl_seed01'; UPDATE deals SET archived = 1 WHERE id = 'dl_seed01'",
  );
  const answer = await proposed(db, "unarchive_deal", "dl_seed01");
  assert.match(answer.text, /: bring this deal back\n/);
  const result = await applyChanges(ctxFor(db, "apply_changes"), answer.id, DEPS);
  assert.equal((await dealRow(db, "dl_seed01"))?.archived, 0);
  await undoChange(ctxFor(db, "undo_change"), result.changeId);
  assert.equal((await dealRow(db, "dl_seed01"))?.archived, 1);
});

test("propose_changes refuses unarchive_deal for a deal that isn't archived, and archive_deal for one that is", async () => {
  const db = await seeded("UPDATE deals SET archived = 1 WHERE id = 'dl_seed02'");
  await assert.rejects(proposed(db, "unarchive_deal", "dl_seed01"), /isn't archived\. Nothing to do\./);
  await assert.rejects(proposed(db, "archive_deal", "dl_seed02"), /archived already\. Nothing to do\./);
});

test("an archived deal is in no read: the board and pipeline data, Today's deals due, the views, the counts", async () => {
  const db = await seeded("UPDATE deals SET archived = 1, next_at = '2026-11-18T17:00:00.000Z' WHERE id = 'dl_seed01'");
  const ids = (items: { id: string }[]) => items.map((item) => item.id);
  assert.ok(!ids(await listDealsFiltered(db, {}, NOW, DEFAULT_TZ)).includes("dl_seed01"), "list_deals");
  const summary = await pipelineSummary(db, NOW, DEFAULT_TZ);
  assert.ok(!summary.stages.flatMap((stage) => ids(stage.deals)).includes("dl_seed01"), "pipeline_summary stages");
  const all = await db.prepare("SELECT COUNT(*) AS n FROM deals WHERE archived = 0").first<{ n: number }>();
  assert.equal(summary.total, all?.n, "pipeline_summary total");
  const due = await whatsDue(db, NOW, DEFAULT_TZ);
  assert.ok(![...ids(due.overdueDeals), ...ids(due.todayDeals)].includes("dl_seed01"), "whats_due and Today");
  assert.ok(!ids((await dealsInView(db, NOW, DEFAULT_TZ, {}, { key: "created", dir: "asc" })).items).includes("dl_seed01"), "deal views");
  const counts = await stageCounts(db);
  const byStage = await db.prepare("SELECT stage_key, COUNT(*) AS n FROM deals WHERE archived = 0 GROUP BY stage_key").all<{ stage_key: string; n: number }>();
  assert.deepEqual([...counts].sort(), byStage.results.map((row) => [row.stage_key, row.n] as const).sort());
});

test("get_deal on an archived deal says it is archived in its data", async () => {
  const db = await seeded("UPDATE deals SET archived = 1 WHERE id = 'dl_seed01'");
  const brief = await getDealBrief(db, "dl_seed01", DEFAULT_TZ, NOW);
  assert.equal(brief.deal.archived, true);
});
