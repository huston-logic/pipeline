// No open task is ever on an archived deal (decision 0068): reopening, adding and undoing are refused.
import assert from "node:assert/strict";
import { test } from "node:test";
import { timeDb } from "../../tests/helpers/time-seed.ts";
import { openTestDb } from "../db/sqlite-d1.ts";
import type { Db } from "../db/db.ts";
import { addDeal } from "./add-deal.ts";
import { archiveDeal, unarchiveDeal } from "./archive-deal.ts";
import type { Ctx } from "./change.ts";
import { proposeChanges } from "./proposals.ts";
import { setTaskStatus } from "./set-task-status.ts";
import { addTask, completeTask } from "./tasks.ts";
import { startTimer, stopTimer } from "./timer.ts";
import { undoChange } from "./undo.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const LATER = new Date("2026-11-20T18:00:00.000Z");
const DEPS = { extraOwnerEmails: [] };
const ctxFor = (db: Db, tool: string, now = LATER): Ctx => ({ db, now, actor: "owner", tool });

async function archivedWithDoneTask(db: Db) {
  const kim = await addDeal(ctxFor(db, "add_deal", NOW), { name: "Kim Example" });
  const done = await addTask(ctxFor(db, "add_task", NOW), { dealId: kim.dealId, title: "Send the price list" });
  await completeTask(ctxFor(db, "complete_task", NOW), done.taskId);
  await archiveDeal(ctxFor(db, "archive_deal"), kim.dealId);
  return { ...kim, doneTaskId: done.taskId };
}

test("reopening a closed task on an archived deal is refused, as a service and as a proposal", async () => {
  const db = await openTestDb();
  const kim = await archivedWithDoneTask(db);
  const refusal = /Task "Send the price list" is on an archived deal\. Bring the deal back first\./;
  await assert.rejects(setTaskStatus(ctxFor(db, "update_task"), kim.doneTaskId, { status: "not_started" }), refusal);
  await assert.rejects(
    proposeChanges({ ...ctxFor(db, "propose_changes"), actor: "ai" }, { actions: [{ action: "update_task", task: kim.doneTaskId, status: "in_progress" } as never] }, DEPS),
    refusal,
  );
  await unarchiveDeal(ctxFor(db, "unarchive_deal"), kim.dealId);
  await setTaskStatus(ctxFor(db, "update_task"), kim.doneTaskId, { status: "not_started" });
});

test("adding a task to an archived deal is refused, also right after archive_deal in one proposal", async () => {
  const db = await openTestDb();
  const kim = await archivedWithDoneTask(db);
  await assert.rejects(addTask(ctxFor(db, "add_task"), { dealId: kim.dealId, title: "Call" }), /is archived, so it can't take a new task\. Bring the deal back first\./);

  const other = await addDeal(ctxFor(db, "add_deal"), { name: "Lee Example" });
  await assert.rejects(
    proposeChanges(
      { ...ctxFor(db, "propose_changes"), actor: "ai" },
      { actions: [{ action: "archive_deal", deal: other.dealId }, { action: "add_task", deal: other.dealId, title: "Call Lee" }] as never },
      DEPS,
    ),
    /is archived, so it can't take a new task/,
  );
});

test("a timer's next-step task on an archived deal is refused, but the timer still stops without one", async () => {
  const db = await timeDb(NOW);
  await startTimer(ctxFor(db, "start_timer", NOW), { deal: "dl_seed01" });
  await archiveDeal(ctxFor(db, "archive_deal", new Date(NOW.getTime() + 600_000)), "dl_seed01");
  const stopAt = ctxFor(db, "stop_timer", new Date(NOW.getTime() + 1_200_000));
  await assert.rejects(stopTimer(stopAt, { nextStepDate: "2026-11-25" }), /is archived, so it can't take a new task/);
  await stopTimer(stopAt, {});
});

test("undoing unarchive_deal is refused while the deal has open tasks, and allowed when it has none", async () => {
  const db = await openTestDb();
  const kim = await addDeal(ctxFor(db, "add_deal", NOW), { name: "Kim Example" });
  await archiveDeal(ctxFor(db, "archive_deal"), kim.dealId);
  const back = await unarchiveDeal(ctxFor(db, "unarchive_deal"), kim.dealId);
  const task = await addTask(ctxFor(db, "add_task"), { dealId: kim.dealId, title: "Call Kim" });
  await assert.rejects(
    undoChange(ctxFor(db, "undo_change"), back.changeId),
    /has open tasks now\. Archive it with archive_deal \(or on its page\) instead, which moves them to the person\./,
  );
  await completeTask(ctxFor(db, "complete_task"), task.taskId);
  await undoChange(ctxFor(db, "undo_change"), back.changeId);
});
