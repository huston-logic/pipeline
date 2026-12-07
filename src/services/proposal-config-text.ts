// Configuration changes in a proposal list (decision 0071), shown from the rows the plan writes: a new document as its
// whole text, a replaced one as exactly the lines that change, which with the reads guard on the old version is what a yes writes.
import type { Row } from "./change.ts";
import { lineDiff, splitLines } from "./line-diff.ts";
import type { Item } from "./proposal-text.ts";

/** An item and the columns of its row that it shows. */
export interface ConfigItem {
  item: Item;
  shows: string[];
}

/** A rulebook document: the whole text when new, else a line per edit (`  - line 3, removes: ...`). */
export function rulebookItem(before: Row | null, after: Row): ConfigItem {
  const name = String(after.name);
  const record = `Rulebook "${name}"`;
  const shows = ["name", "markdown"];
  if (before === null) return { item: { record, id: name, fields: [{ field: "text", to: String(after.markdown) }] }, shows };
  const edits = lineDiff(splitLines(String(before.markdown)), splitLines(String(after.markdown)));
  const lines = edits.map((edit) => `  - line ${edit.line}, ${edit.kind}: ${edit.text === "" ? "(blank line)" : lineText(edit.text)}`);
  return { item: { record, id: name, fields: [], lines }, shows };
}

/** A line as the owner reads it. Spaces and tabs at its end don't show on the board, so they are named. */
function lineText(text: string): string {
  const visible = text.trimEnd();
  const end = text.slice(visible.length);
  if (end === "") return visible;
  const what = /^ +$/.test(end) ? `${end.length} ${end.length === 1 ? "space" : "spaces"}` : `${end.length} spaces or tabs`;
  return visible === "" ? `(blank line with ${what})` : `${visible} (ends with ${what})`;
}
