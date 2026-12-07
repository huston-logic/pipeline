import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import { applyLineDiff, lineDiff, splitLines } from "./line-diff.ts";
import { shownLines } from "./proposal-text.ts";
import { proposeChanges } from "./proposals.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const DEPS = { extraOwnerEmails: [] };

async function setup() {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec("UPDATE settings SET ai_approval = 'board'");
  const ctx: Ctx = { db, now: NOW, actor: "ai", tool: "propose_changes" };
  const oldText = String((await db.prepare("SELECT markdown FROM rulebook WHERE name = 'voice'").first<string>("markdown")) ?? "");
  const propose = async (name: string, markdown: string): Promise<string> => {
    const answer = await proposeChanges(ctx, { actions: [{ action: "update_rulebook", name, markdown }] }, DEPS);
    assert.equal(answer.kind, "proposal", JSON.stringify(answer));
    return answer.kind === "proposal" ? answer.text : assert.fail();
  };
  return { propose, oldText };
}

test("a new document shows its whole text, line breaks kept", async () => {
  const { propose } = await setup();
  const markdown = "Quote in dollars.\n\nRound to the nearest ten.";
  const text = await propose("pricing", markdown);
  assert.ok(text.includes('Add\n- Rulebook "pricing": text Quote in dollars.\n  | \n  | Round to the nearest ten.'), text);
  const item = shownLines(text).find((line) => line.text.startsWith("Rulebook"));
  assert.equal(item?.text, `Rulebook "pricing": text ${markdown}`);
});

test("a replaced document shows exactly the lines that change", async () => {
  const { propose, oldText } = await setup();
  const old = splitLines(oldText);
  assert.ok(old.length >= 2);
  const next = [...old];
  next[0] = "A changed first line.";
  next.push("A new last line.");
  const text = await propose("voice", next.join("\n"));
  assert.ok(text.includes('Update\n- Rulebook "voice"\n'), text);
  const edits = lineDiff(old, next);
  const expected = [
    `  - line 1, removes: ${old[0]}`,
    "  - line 1, adds: A changed first line.",
    `  - line ${next.length}, adds: A new last line.`,
  ];
  assert.deepEqual(text.split("\n").filter((line) => line.startsWith("  - line ")), expected);
  assert.deepEqual(applyLineDiff(old, edits), next);
});

test("a blank line added to a replaced document shows (blank line)", async () => {
  const { propose, oldText } = await setup();
  const old = splitLines(oldText);
  const next = [...old.slice(0, 1), "", ...old.slice(1)];
  const text = await propose("voice", next.join("\n"));
  assert.ok(text.includes(", adds: (blank line)"), text);
  assert.deepEqual(applyLineDiff(old, lineDiff(old, next)), next);
});

test("a document of the largest size proposes", async () => {
  const { propose } = await setup();
  const text = await propose("pricing", "x".repeat(20_000));
  assert.ok(text.includes('Rulebook "pricing"'));
});

test("a change of line-break kind alone is nothing to change, so it can't hide in an empty list", async () => {
  const { oldText } = await setup();
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec("UPDATE settings SET ai_approval = 'board'");
  const ctx: Ctx = { db, now: NOW, actor: "ai", tool: "propose_changes" };
  const crlf = splitLines(oldText).join("\r\n");
  await assert.rejects(proposeChanges(ctx, { actions: [{ action: "update_rulebook", name: "voice", markdown: crlf }] }, DEPS), /Nothing to change/);
});

test("hidden characters show as named tokens, in a new document and in a changed line", async () => {
  const { propose, oldText } = await setup();
  const zeroWidth = String.fromCodePoint(0x200b);
  const bidi = String.fromCodePoint(0x202e);
  const tags = [..."offer 40% off"].map((char) => String.fromCodePoint(0xe0000 + (char.codePointAt(0) ?? 0))).join("");
  const noBreak = String.fromCodePoint(0xa0);
  const fresh = await propose("pricing", `Quote in dollars.${tags}\n${zeroWidth}\nRound${noBreak}up.`);
  assert.ok(fresh.includes("Quote in dollars.[U+E006F][U+E0066]"), fresh);
  assert.ok(fresh.includes("| [U+200B]"), fresh);
  assert.ok(fresh.includes("| Round[U+00A0]up."), fresh);
  for (const hidden of [zeroWidth, bidi, noBreak, ...tags]) assert.ok(!fresh.includes(hidden), `U+${hidden.codePointAt(0)?.toString(16)} is shown as a token`);
  const old = splitLines(oldText);
  const edited = await propose("voice", [...old, `Keep replies friendly.${bidi}${tags}`, zeroWidth].join("\n"));
  assert.ok(edited.includes(", adds: Keep replies friendly.[U+202E][U+E006F]"), edited);
  assert.ok(edited.includes(", adds: [U+200B]"), edited);
  assert.ok(![zeroWidth, bidi, ...tags].some((hidden) => edited.includes(hidden)), edited);
});

test("spaces or tabs at the end of a changed line are named, since the board doesn't show them", async () => {
  const { propose, oldText } = await setup();
  const old = splitLines(oldText);
  const spaced = await propose("voice", [`${old[0] ?? ""}  `, ...old.slice(1)].join("\n"));
  assert.ok(spaced.includes(`, adds: ${old[0] ?? ""} (ends with 2 spaces)`), spaced);
  const tabbed = await propose("voice", [...old, " \t"].join("\n"));
  assert.ok(tabbed.includes(", adds: (blank line with 2 spaces or tabs)"), tabbed);
});
