import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { connectInMemory, fails, ok, okText } from "../../tests/helpers/mcp-client.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { applyChanges } from "../services/proposals.ts";
import { updateRulebook } from "../services/rulebook.ts";
import { undoChange } from "../services/undo.ts";
import { DEFAULT_TZ } from "../time.ts";
import { createMcpServer } from "./server.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const ORIGIN = "https://pipeline.example.com";

async function setup() {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  const c = await connectInMemory(createMcpServer({ db, now: () => NOW, origin: ORIGIN }));
  const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>("n")) ?? -1;
  const text = async (name: string) => db.prepare("SELECT markdown FROM rulebook WHERE name = ?").bind(name).first<string>("markdown");
  return { db, c, count, text };
}

const owner = (db: Awaited<ReturnType<typeof setup>>["db"]) => ({ db, now: NOW, actor: "owner" as const, tool: "apply_changes" });

async function voiceWithNewLastLine(c: Awaited<ReturnType<typeof setup>>["c"]): Promise<{ old: string; next: string }> {
  const docs = (await ok(c, "get_rulebook", { name: "voice" })).data as { documents: { markdown: string }[] };
  const old = docs.documents[0]?.markdown ?? "";
  return { old, next: `${old}\nAlways sound warm.` };
}

test("in chat update_rulebook writes at once, and a list may not hold it", async () => {
  const { c, text } = await setup();
  const { old, next } = await voiceWithNewLastLine(c);
  const done = await ok(c, "update_rulebook", { name: "voice", markdown: next });
  assert.match(done.headline, /^Updated rulebook document "voice"/);
  assert.equal(await text("voice"), next);
  assert.notEqual(old, next);
  assert.match(await fails(c, "propose_changes", { actions: [{ action: "update_rulebook", name: "voice", markdown: "x" }] }), /writes at once while the owner approves in chat/);
});

test("on the board only update_rulebook proposes in plain words and writes nothing", async () => {
  const { db, c, count, text } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const { old, next } = await voiceWithNewLastLine(c);
  const audits = await count("audit_log");
  const answer = await okText(c, "update_rulebook", { name: "voice", markdown: next });
  assert.match(answer.headline, /Approve on the board: .*\/pending\./);
  assert.match(answer.headline, /Update\n- Rulebook "voice"/);
  // toolText folds each line's runs of spaces into one; the stored list the board shows keeps the indent.
  assert.match(answer.headline, /\n - line \d+, adds: Always sound warm\./);
  assert.equal(await text("voice"), old);
  assert.equal(await count("audit_log"), audits);

  const added = await okText(c, "update_rulebook", { name: "pricing", markdown: "Quote in whole dollars." });
  assert.match(added.headline, /Add\n- Rulebook "pricing": text /);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM rulebook WHERE name = 'pricing'").first<number>("n"), 0);

  assert.match(
    await fails(c, "propose_changes", { actions: [{ action: "update_rulebook", name: "voice", markdown: next }, { action: "add_task", title: "Review the voice" }] }),
    /goes in a list of its own/,
  );
});

test("the AI can't apply it; the owner's Approve writes one change, and Undo restores the old text", async () => {
  const { db, c, count, text } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const { old, next } = await voiceWithNewLastLine(c);
  const id = ((await okText(c, "update_rulebook", { name: "voice", markdown: next })).data as { proposal: string }).proposal;
  const audits = await count("audit_log");
  assert.match(await fails(c, "apply_changes", { proposal: id }), /\/pending/);
  assert.equal(await text("voice"), old);
  assert.equal(await count("audit_log"), audits);

  await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  assert.equal(await text("voice"), next);
  assert.equal(await count("audit_log"), audits + 1);
  const row = await db.prepare("SELECT id, tool, actor FROM audit_log ORDER BY rowid DESC LIMIT 1").first<{ id: string; tool: string; actor: string }>();
  assert.equal(row?.tool, "apply_changes");
  assert.equal(row?.actor, "owner");

  await undoChange({ db, now: NOW, actor: "owner", tool: "undo_change" }, row?.id ?? "");
  assert.equal(await text("voice"), old);
});

test("a document changed since the list was made refuses the apply and leaves the owner's text", async () => {
  const { db, c, text } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const { next } = await voiceWithNewLastLine(c);
  const id = ((await okText(c, "update_rulebook", { name: "voice", markdown: next })).data as { proposal: string }).proposal;
  await updateRulebook({ db, now: NOW, actor: "owner", tool: "update_rulebook" }, "voice", "The owner's own voice.");
  await assert.rejects(applyChanges(owner(db), id, { extraOwnerEmails: [] }), /changed since this list was made/);
  assert.equal(await text("voice"), "The owner's own voice.");
});

test("a second apply of the same proposal writes nothing", async () => {
  const { db, c, count } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  const { next } = await voiceWithNewLastLine(c);
  const id = ((await okText(c, "update_rulebook", { name: "voice", markdown: next })).data as { proposal: string }).proposal;
  await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  const audits = await count("audit_log");
  const again = await applyChanges(owner(db), id, { extraOwnerEmails: [] });
  assert.match(again.summary, /already applied/);
  assert.equal(again.applied, 0);
  assert.equal(await count("audit_log"), audits);
});

test("with approval back in chat update_rulebook writes at once again", async () => {
  const { db, c, text } = await setup();
  await ok(c, "update_settings", { approveIn: "board" });
  await db.prepare("UPDATE settings SET ai_approval = 'chat'").run();
  const { next } = await voiceWithNewLastLine(c);
  const done = await ok(c, "update_rulebook", { name: "voice", markdown: next });
  assert.match(done.headline, /^Updated rulebook document "voice"/);
  assert.equal(await text("voice"), next);
});
