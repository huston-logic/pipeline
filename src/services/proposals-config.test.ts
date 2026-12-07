import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import { ReadMemo } from "./memo.ts";
import type { RecordAction } from "./proposal-actions.ts";
import { checkGatedActions } from "./proposals.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");

const rulebook: RecordAction = { action: "update_rulebook", name: "voice", markdown: "Warm and short." };
const task: RecordAction = { action: "add_task", title: "Call Pat Example" };

async function ctxWith(approval: "chat" | "board"): Promise<Ctx> {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec(`UPDATE settings SET ai_approval = '${approval}'`);
  return { db, now: NOW, actor: "ai", tool: "propose_changes", memo: new ReadMemo(db) };
}

test("a list holding update_rulebook is refused while the owner approves in chat", async () => {
  await assert.rejects(
    checkGatedActions(await ctxWith("chat"), [rulebook]),
    /update_rulebook writes at once while the owner approves in chat; it goes in a list only while they approve on the board only\./,
  );
});

test("under board, update_rulebook alone passes and with another action is refused", async () => {
  const ctx = await ctxWith("board");
  await checkGatedActions(ctx, [rulebook]);
  await assert.rejects(
    checkGatedActions(ctx, [rulebook, task]),
    /A change to the rulebook goes in a list of its own\. Send it alone, then the other changes as their own list\./,
  );
});

test("a list with no rule or configuration action is not checked", async () => {
  await checkGatedActions(await ctxWith("chat"), [task]);
});
