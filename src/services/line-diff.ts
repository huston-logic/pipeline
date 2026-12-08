// The owner sees exactly which lines a yes writes (decision 0071), so a replaced rulebook document is shown as
// line edits; the tests use applyLineDiff to prove the edits rebuild the new lines. Minimal when the changed middle is
// small, else exact only.

export type LineEdit = { kind: "removes" | "adds"; line: number; text: string };

export const DIFF_MAX_PAIRS = 250_000;

const LINE_BREAK = new RegExp("\\r\\n|[\\n\\r\\v\\f\\u0085\\u2028\\u2029]");

const ANY_BREAK = new RegExp(LINE_BREAK.source, "g");

/**
 * The text with every line break written as "\n". A stored text a list shows as lines (a rulebook document, a campaign
 * body) is kept this way, so a change of break kind alone can't write while the list shows nothing.
 */
export const plainBreaks = (text: string): string => text.replace(ANY_BREAK, "\n");

/** Splits text into lines the way the proposal list does: on \r\n and on any of \n \r \v \f \u0085 \u2028 \u2029. */
export function splitLines(text: string): string[] {
  return text === "" ? [] : text.split(LINE_BREAK);
}

/** Pairs of (old index, new index) of lines kept, in order, for the middle part. */
function keptPairs(a: readonly string[], b: readonly string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  const kept: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      kept.push([i, j]);
      i++;
      j++;
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) i++;
    else j++;
  }
  return kept;
}

/** The edits that turn `before` into `after`, in document order; removals come before additions in a stretch. */
export function lineDiff(before: readonly string[], after: readonly string[]): LineEdit[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endA = before.length;
  let endB = after.length;
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
    endA--;
    endB--;
  }
  const a = before.slice(start, endA);
  const b = after.slice(start, endB);
  const kept: [number, number][] = a.length * b.length <= DIFF_MAX_PAIRS ? keptPairs(a, b) : [];
  kept.push([a.length, b.length]);

  const edits: LineEdit[] = [];
  let i = 0;
  let j = 0;
  for (const [ki, kj] of kept) {
    for (; i < ki; i++) edits.push({ kind: "removes", line: start + i + 1, text: a[i] ?? "" });
    for (; j < kj; j++) edits.push({ kind: "adds", line: start + j + 1, text: b[j] ?? "" });
    i = ki + 1;
    j = kj + 1;
  }
  return edits;
}

/** Applies edits made by lineDiff to `before`; gives `after` back. */
export function applyLineDiff(before: readonly string[], edits: readonly LineEdit[]): string[] {
  const out: string[] = [];
  let i = 0;
  let j = 0;
  for (const edit of edits) {
    if (edit.kind === "removes") {
      for (; i < edit.line - 1; i++, j++) out.push(before[i] ?? "");
      i++;
    } else {
      for (; j < edit.line - 1; i++, j++) out.push(before[i] ?? "");
      out.push(edit.text);
      j++;
    }
  }
  for (; i < before.length; i++) out.push(before[i] ?? "");
  return out;
}
