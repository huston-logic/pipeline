import assert from "node:assert/strict";
import { test } from "node:test";
import { applyLineDiff, DIFF_MAX_PAIRS, lineDiff, splitLines } from "./line-diff.ts";

function roundTrip(before: string[], after: string[]) {
  const edits = lineDiff(before, after);
  assert.deepEqual(applyLineDiff(before, edits), after);
  return edits;
}

test("identical documents have no edits", () => {
  assert.deepEqual(roundTrip(["a", "b"], ["a", "b"]), []);
});

test("empty to text adds every line", () => {
  assert.deepEqual(roundTrip([], ["a", "b"]), [
    { kind: "adds", line: 1, text: "a" },
    { kind: "adds", line: 2, text: "b" },
  ]);
});

test("text to empty removes every line", () => {
  assert.deepEqual(roundTrip(["a", "b"], []), [
    { kind: "removes", line: 1, text: "a" },
    { kind: "removes", line: 2, text: "b" },
  ]);
});

test("an insert in the middle", () => {
  assert.deepEqual(roundTrip(["a", "c"], ["a", "b", "c"]), [{ kind: "adds", line: 2, text: "b" }]);
});

test("a delete", () => {
  assert.deepEqual(roundTrip(["a", "b", "c"], ["a", "c"]), [{ kind: "removes", line: 2, text: "b" }]);
});

test("a replaced line removes before it adds", () => {
  assert.deepEqual(roundTrip(["a", "b", "c"], ["a", "x", "c"]), [
    { kind: "removes", line: 2, text: "b" },
    { kind: "adds", line: 2, text: "x" },
  ]);
});

test("blank lines are kept as empty lines", () => {
  const edits = roundTrip(["a", "", "b"], ["a", "", "", "b"]);
  assert.deepEqual(edits, [{ kind: "adds", line: 3, text: "" }]);
});

test("a change at the start and at the end", () => {
  roundTrip(["a", "b", "c"], ["x", "b", "y"]);
  assert.deepEqual(roundTrip(["a", "b"], ["x", "b"]), [
    { kind: "removes", line: 1, text: "a" },
    { kind: "adds", line: 1, text: "x" },
  ]);
  assert.deepEqual(roundTrip(["a", "b"], ["a", "y"]), [
    { kind: "removes", line: 2, text: "b" },
    { kind: "adds", line: 2, text: "y" },
  ]);
});

test("splitLines splits on every line break kind", () => {
  assert.deepEqual(splitLines("a\r\nb\nc\rd\ve\ff\u0085g\u2028h\u2029i"), [
    "a", "b", "c", "d", "e", "f", "g", "h", "i",
  ]);
  assert.deepEqual(splitLines("a\n\nb\n"), ["a", "", "b", ""]);
  assert.deepEqual(splitLines(""), []);
});

test("a big different middle falls back to remove all, add all", () => {
  const old = Array.from({ length: 600 }, (_, i) => `old ${i}`);
  const fresh = Array.from({ length: 600 }, (_, i) => `new ${i}`);
  assert.ok(old.length * fresh.length > DIFF_MAX_PAIRS);
  const before = ["top", ...old, "end"];
  const after = ["top", ...fresh, "end"];
  const edits = roundTrip(before, after);
  assert.equal(edits.length, 1200);
  assert.deepEqual(
    edits.slice(0, 600),
    old.map((text, i) => ({ kind: "removes", line: i + 2, text })),
  );
  assert.deepEqual(
    edits.slice(600),
    fresh.map((text, i) => ({ kind: "adds", line: i + 2, text })),
  );
});

test("200 seeded random pairs round-trip", () => {
  let seed = 12345;
  const next = (n: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  const doc = (): string[] => Array.from({ length: next(12) }, () => ["a", "b", "c", ""][next(4)] ?? "");
  for (let k = 0; k < 200; k++) roundTrip(doc(), doc());
});
