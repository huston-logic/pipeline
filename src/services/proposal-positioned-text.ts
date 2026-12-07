// Positioned configuration tables in a proposal list (decision 0071): stages, project statuses, person statuses,
// sub-statuses and saved views are rows with a label (a view's name) and a `position`, renumbered 1..n inside the change
// that adds, moves or archives one (a sub-status inside its own status, a view inside its own module). The list shows
// the row the action is about and, when the live order changes, one line `order A, B, C -> A, B, New, C`, which covers
// every shifted position (archived rows' places are never shown to anyone).
import type { ViewModule } from "../db/db.ts";
import type { ChangeInput, ChangeTable, Row, RowChange } from "./change.ts";
import { changedColumns } from "./change.ts";
import { personStatusRows, projectStatusRows, type Reader, readerOf, stageRows, subStatusRows } from "./memo.ts";
import { keyFields, namedHidden, quotedText } from "./proposal-config-text.ts";
import type { Item } from "./proposal-text.ts";
import { parseColumns, parseFilters, parseSort } from "./view-spec.ts";
import { columnWords, filterLabels, filterWords, sortLine, viewRows } from "./views.ts";

/** A column besides the label that the item shows: its field name, and how each stored value reads. */
interface Extra {
  column: string;
  field: string;
  words?: Record<string, string>;
  /** Free text, shown quoted (`quotedText`); "(none)" when empty. */
  quoted?: boolean;
}

/** How a row's column reads in words, for the columns whose stored text is not the words (a view's filters). */
type Readers = Record<string, (row: Row) => string>;

interface PositionedSpec {
  table: ChangeTable;
  /** How the record is named: `Stage "Demo booked"`. */
  noun: string;
  /** The column that names a row; `label` unless it is another. */
  nameColumn?: string;
  idOf: (row: Row) => string;
  extras: Extra[];
  /** Columns an added row writes that no text shows (an id, a flag that is always off). */
  quiet: string[];
  /** Whether an added row's key is shown when it is not the label's plain slug. */
  keyed?: boolean;
  /** Rows ordered together with the subject (a sub-status's own status); all rows when left out. */
  scope?: (subject: Row) => (row: Row) => boolean;
  /** Reads what the extras' words need from the database, once per list. */
  prepare?: (src: Reader) => Promise<Readers>;
}

const SPECS: readonly PositionedSpec[] = [
  {
    table: "stages",
    noun: "Stage",
    idOf: (row) => String(row.key),
    extras: [{ column: "kind", field: "kind", words: { open: "open", won: "won", lost: "lost", not_now: "not now" } }],
    quiet: ["key"],
    keyed: true,
  },
  {
    table: "project_statuses",
    noun: "Project status",
    idOf: (row) => String(row.key),
    extras: [{ column: "kind", field: "kind", words: { open: "open", closed: "closed" } }],
    quiet: ["key"],
    keyed: true,
  },
  {
    table: "person_statuses",
    noun: "Person status",
    idOf: (row) => String(row.key),
    extras: [{ column: "sub_label", field: "sub-status field", quoted: true }],
    quiet: ["key", "locked"],
    keyed: true,
  },
  {
    table: "person_substatuses",
    noun: "Sub-status",
    idOf: (row) => String(row.id),
    extras: [],
    quiet: ["id", "status_key", "key"],
    keyed: true,
    scope: (subject) => (row) => row.status_key === subject.status_key,
  },
  {
    table: "views",
    noun: "View",
    nameColumn: "name",
    idOf: (row) => String(row.id),
    extras: [
      { column: "filters", field: "filters" },
      { column: "sort", field: "sort" },
      { column: "layout", field: "layout" },
      { column: "columns", field: "columns" },
    ],
    quiet: ["id", "module"],
    scope: (subject) => (row) => row.module === subject.module,
    prepare: async (src) => {
      const labels = await filterLabels(readerOf(src).db);
      const moduleOf = (row: Row) => String(row.module) as ViewModule;
      return {
        filters: (row) => filterWords(moduleOf(row), parseFilters(String(row.filters)), labels, quotedText).join(", ") || "(none)",
        sort: (row) => sortLine(parseSort(moduleOf(row), String(row.sort))),
        columns: (row) => columnWords(moduleOf(row), parseColumns(moduleOf(row), String(row.columns)), labels).join(", "),
      };
    },
  },
];

export interface PositionedItem {
  table: ChangeTable;
  item: Item;
  added: boolean;
  /** The columns of each written row (by id) that the item shows. */
  shows: Map<string, string[]>;
}

const nameOf = (spec: PositionedSpec, row: Row) => namedHidden(String(row[spec.nameColumn ?? "label"]));
const quotedName = (spec: PositionedSpec, row: Row) => quotedText(String(row[spec.nameColumn ?? "label"]));

const livePlaces = (rows: Iterable<Row>): Row[] =>
  [...rows].filter((row) => row.archived === 0).sort((a, b) => Number(a.position) - Number(b.position));

/** Every row of the table as it is now, archived ones too (the memo's snapshot: a plan of one configuration action never feeds it). */
async function wholeTable(src: Reader, table: ChangeTable): Promise<Row[]> {
  if (table === "stages") return (await stageRows(src, { includeArchived: true })) as unknown as Row[];
  if (table === "project_statuses") return (await projectStatusRows(src, { includeArchived: true })) as unknown as Row[];
  if (table === "person_statuses") return (await personStatusRows(src)) as unknown as Row[];
  if (table === "views") return (await viewRows(readerOf(src).db)) as unknown as Row[];
  return (await subStatusRows(src)) as unknown as Row[];
}

/** `Sub-status "Wholesale" of Supplier`: a sub-status is named with its status; `View "Partners" (people)`: a view with its module. */
async function recordOf(src: Reader, spec: PositionedSpec, row: Row): Promise<string> {
  const own = `${spec.noun} ${quotedName(spec, row)}`;
  if (spec.table === "views") return `${own} (${String(row.module)})`;
  if (spec.table !== "person_substatuses") return own;
  const parent = (await personStatusRows(src)).find((status) => status.key === row.status_key);
  return parent === undefined ? own : `${own} of ${quotedText(parent.label)}`;
}

function itemOf(
  spec: PositionedSpec,
  record: string,
  readers: Readers,
  changes: readonly RowChange[],
  targetId: string,
  whole: readonly Row[],
): PositionedItem | null {
  const subject = changes.find((change) => change.id === targetId);
  if (subject === undefined || subject.after === null) return null;
  const { before, after } = subject;
  const nameColumn = spec.nameColumn ?? "label";
  const columns = [nameColumn, "archived", ...spec.extras.map((extra) => extra.column)];
  const changed = before === null ? columns : changedColumns(before, after).filter((column) => columns.includes(column));
  const word = (extra: Extra, row: Row) => {
    const value = row[extra.column];
    if (extra.quoted === true) return value === null || value === undefined || value === "" ? "(none)" : quotedText(String(value));
    return readers[extra.column]?.(row) ?? namedHidden(extra.words?.[String(value)] ?? String(value));
  };
  const fields: Item["fields"] = [];
  if (before === null) {
    for (const extra of spec.extras) fields.push({ field: extra.field, to: namedHidden(word(extra, after)) });
    if (spec.keyed === true) fields.push(...keyFields(after));
  } else {
    if (changed.includes(nameColumn)) fields.push({ field: nameColumn === "label" ? "label" : "name", from: quotedName(spec, before), to: quotedName(spec, after) });
    for (const extra of spec.extras) {
      if (changed.includes(extra.column)) fields.push({ field: extra.field, from: namedHidden(word(extra, before)), to: namedHidden(word(extra, after)) });
    }
    if (changed.includes("archived")) fields.push({ field: "", to: after.archived === 1 ? "archive" : "bring back" });
  }
  const inScope = spec.scope === undefined ? () => true : spec.scope(after);
  const now = new Map(whole.map((row) => [spec.idOf(row), row]));
  for (const change of changes) if (change.after !== null) now.set(change.id, change.after);
  const was = livePlaces(whole.filter(inScope));
  const will = livePlaces([...now.values()].filter(inScope));
  if (was.map(spec.idOf).join() !== will.map(spec.idOf).join()) {
    const places = (rows: Row[]) => (rows.length === 0 ? "(none)" : rows.map((row) => nameOf(spec, row)).join(", "));
    fields.push({ field: "order", from: places(was), to: places(will) });
  }
  const shows = new Map(changes.map((change) => [change.id, ["position"]]));
  shows.set(targetId, ["position", ...(before === null ? [...spec.quiet, ...columns] : changed)]);
  return { table: spec.table, item: { record, id: targetId, fields }, added: before === null, shows };
}

/** The items for the positioned tables a change writes: the subject row's item, with the others' shifted places in its order line. */
export async function positionedItems(src: Reader, input: ChangeInput): Promise<PositionedItem[]> {
  const out: PositionedItem[] = [];
  for (const spec of SPECS) {
    const changes = input.changes.filter((change) => change.table === spec.table);
    if (changes.length === 0) continue;
    const targetId = input.target.table === spec.table ? input.target.id : "";
    const subject = changes.find((change) => change.id === targetId);
    if (subject === undefined || subject.after === null) continue;
    const record = await recordOf(src, spec, subject.before ?? subject.after);
    const readers = spec.prepare === undefined ? {} : await spec.prepare(src);
    const item = itemOf(spec, record, readers, changes, targetId, await wholeTable(src, spec.table));
    if (item !== null) out.push(item);
  }
  return out;
}

/** Whether the list builds the table's rows through positionedItems. */
export const isPositionedTable = (table: ChangeTable): boolean => SPECS.some((spec) => spec.table === table);
