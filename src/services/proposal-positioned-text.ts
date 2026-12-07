// Positioned configuration tables in a proposal list (decision 0071): stages and project statuses are rows with a label,
// a kind and a `position`, renumbered 1..n inside the change that adds, moves or archives one. The list shows the row the
// action is about and, when the live order changes, one line `order A, B, C -> A, B, New, C`, which covers every shifted
// position (archived rows' places are never shown to anyone). Person statuses, sub-statuses and views can use the same piece.
import type { ChangeInput, ChangeTable, Row, RowChange } from "./change.ts";
import { changedColumns } from "./change.ts";
import { projectStatusRows, type Reader, stageRows } from "./memo.ts";
import { namedHidden } from "./proposal-config-text.ts";
import type { Item } from "./proposal-text.ts";

interface PositionedSpec {
  table: ChangeTable;
  /** How the record is named: `Stage "Demo booked"`. */
  noun: string;
  /** How each value of the kind column reads. */
  kinds: Record<string, string>;
}

const SPECS: readonly PositionedSpec[] = [
  { table: "stages", noun: "Stage", kinds: { open: "open", won: "won", lost: "lost", not_now: "not now" } },
  { table: "project_statuses", noun: "Project status", kinds: { open: "open", closed: "closed" } },
];

export interface PositionedItem {
  table: ChangeTable;
  item: Item;
  added: boolean;
  /** The columns of each written row (by id) that the item shows. */
  shows: Map<string, string[]>;
}

const label = (row: Row) => namedHidden(String(row.label));

const livePlaces = (rows: Iterable<Row>): Row[] =>
  [...rows].filter((row) => row.archived === 0).sort((a, b) => Number(a.position) - Number(b.position));

/** Every row of the table as it is now, archived ones too (the memo's snapshot: a plan of one configuration action never feeds it). */
async function wholeTable(src: Reader, table: ChangeTable): Promise<Row[]> {
  const rows = table === "stages" ? await stageRows(src, { includeArchived: true }) : await projectStatusRows(src, { includeArchived: true });
  return rows as unknown as Row[];
}

function itemOf(spec: PositionedSpec, changes: readonly RowChange[], targetId: string, whole: readonly Row[]): PositionedItem | null {
  const subject = changes.find((change) => change.id === targetId);
  if (subject === undefined || subject.after === null) return null;
  const { before, after } = subject;
  const word = (value: unknown) => spec.kinds[String(value)] ?? String(value);
  const changed = before === null ? ["label", "kind"] : changedColumns(before, after).filter((column) => ["label", "kind", "archived"].includes(column));
  const fields: Item["fields"] = [];
  if (before === null) fields.push({ field: "kind", to: word(after.kind) });
  else {
    if (changed.includes("label")) fields.push({ field: "label", from: label(before), to: label(after) });
    if (changed.includes("kind")) fields.push({ field: "kind", from: word(before.kind), to: word(after.kind) });
    if (changed.includes("archived")) fields.push({ field: "", to: after.archived === 1 ? "archive" : "bring back" });
  }
  const now = new Map(whole.map((row) => [String(row.key), row]));
  for (const change of changes) if (change.after !== null) now.set(change.id, change.after);
  const was = livePlaces(whole);
  const will = livePlaces(now.values());
  if (was.map((row) => row.key).join() !== will.map((row) => row.key).join()) {
    fields.push({ field: "order", from: was.map(label).join(", "), to: will.map(label).join(", ") });
  }
  const shows = new Map(changes.map((change) => [change.id, ["position"]]));
  shows.set(targetId, ["position", ...(before === null ? ["key", "label", "kind", "archived"] : changed)]);
  return { table: spec.table, item: { record: `${spec.noun} "${label(before ?? after)}"`, id: targetId, fields }, added: before === null, shows };
}

/** The items for the positioned tables a change writes: the subject row's item, with the others' shifted places in its order line. */
export async function positionedItems(src: Reader, input: ChangeInput): Promise<PositionedItem[]> {
  const out: PositionedItem[] = [];
  for (const spec of SPECS) {
    const changes = input.changes.filter((change) => change.table === spec.table);
    if (changes.length === 0) continue;
    const item = itemOf(spec, changes, input.target.table === spec.table ? input.target.id : "", await wholeTable(src, spec.table));
    if (item !== null) out.push(item);
  }
  return out;
}

/** Whether the list builds the table's rows through positionedItems. */
export const isPositionedTable = (table: ChangeTable): boolean => SPECS.some((spec) => spec.table === table);
