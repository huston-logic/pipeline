// Configuration changes in a proposal list (decision 0071), shown from the rows the plan writes: a new document as its
// whole text, a replaced one as exactly the lines that change, which with the reads guard on the old version is what a yes writes.
import type { Row } from "./change.ts";
import { lineDiff, splitLines } from "./line-diff.ts";
import type { Item } from "./proposal-text.ts";
import { slugOf } from "./slug.ts";
import { formatMoney } from "./time-format.ts";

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
  if (before === null) return { item: { record, id: name, fields: [{ field: "text", to: namedHidden(String(after.markdown)) }] }, shows };
  return { item: { record, id: name, fields: [], lines: changedLines(String(before.markdown), String(after.markdown)) }, shows };
}

/** Exactly the lines that change between two texts (`  - line 3, removes: ...`), hidden characters named. */
export function changedLines(before: string, after: string): string[] {
  return lineDiff(splitLines(before), splitLines(after)).map((edit) => `  - line ${edit.line}, ${edit.kind}: ${edit.text === "" ? "(blank line)" : lineText(edit.text)}`);
}

/**
 * An added row's key is the slug of its label, made unique against the keys taken (archived rows too). When it is not
 * the label's plain slug, the list says what it will be, so the owner knows the key a rule or a view will carry.
 */
export function keyFields(after: Row): Item["fields"] {
  let plain: string | null = null;
  try {
    plain = slugOf(String(after.label));
  } catch {
    plain = null;
  }
  return after.key === plain ? [] : [{ field: "key", to: String(after.key) }];
}

const FIELD_PLACES: Record<string, string> = { contact: "people", deal: "deals", project: "projects" };

/** Each choice in quotes ("Small, Medium", "Large"), so a comma inside a choice can't pass for two choices. */
const choiceList = (row: Row): string => {
  if (row.choices === null || row.choices === undefined) return "";
  const parsed: unknown = JSON.parse(String(row.choices));
  return Array.isArray(parsed) ? parsed.map((choice) => quotedText(String(choice))).join(", ") : "";
};

/** A custom field: its type and every choice in order when added; a rename, the choices before and after, archive when updated. */
export function fieldItem(before: Row | null, after: Row): ConfigItem {
  const record = `Field ${quotedText(String((before ?? after).label))} on ${FIELD_PLACES[String(after.entity)] ?? String(after.entity)}`;
  const id = String(after.id);
  const fields: Item["fields"] = [];
  if (before === null) {
    fields.push({ field: "type", to: String(after.type) });
    if (after.type === "choice") fields.push({ field: "choices", to: choiceList(after) });
    fields.push(...keyFields(after));
    const shows = ["entity", "key", "label", "type", "choices", "archived"];
    return { item: { record, id, fields }, shows };
  }
  const shows: string[] = [];
  if (before.label !== after.label) {
    fields.push({ field: "label", from: quotedText(String(before.label)), to: quotedText(String(after.label)) });
    shows.push("label");
  }
  if (before.choices !== after.choices) {
    fields.push({ field: "choices", from: choiceList(before), to: choiceList(after) });
    shows.push("choices");
  }
  if (before.archived !== after.archived) {
    fields.push({ field: "", to: after.archived === 1 ? "archive" : "bring back" });
    shows.push("archived");
  }
  return { item: { record, id, fields }, shows };
}

const rateText = (rate: unknown): string => (typeof rate === "number" ? `${formatMoney(rate)}/h` : "no rate");

const billingText = (row: Row): string => (row.billable_default === 1 ? "billable by default" : "not billable by default");

/**
 * A work type (decision 0071): added, its rate and whether it is billable by default; updated, only what changes. A
 * restore also moves it to the last place (its position is always the end), which "bring back" says.
 */
export function workTypeItem(before: Row | null, after: Row): ConfigItem {
  const record = `Work type ${quotedText(String((before ?? after).name))}`;
  const id = String(after.id);
  if (before === null) {
    const fields: Item["fields"] = [after.hourly_rate === null ? { field: "", to: "no rate" } : { field: "rate", to: rateText(after.hourly_rate) }, { field: "", to: billingText(after) }];
    return { item: { record, id, fields }, shows: ["name", "hourly_rate", "billable_default", "position", "archived"] };
  }
  const fields: Item["fields"] = [];
  const shows: string[] = [];
  if (before.name !== after.name) {
    fields.push({ field: "name", from: quotedText(String(before.name)), to: quotedText(String(after.name)) });
    shows.push("name");
  }
  if (before.hourly_rate !== after.hourly_rate) {
    fields.push({ field: "rate", from: rateText(before.hourly_rate), to: rateText(after.hourly_rate) });
    shows.push("hourly_rate");
  }
  if (before.billable_default !== after.billable_default) {
    fields.push({ field: "", to: `${billingText(before)} -> ${billingText(after)}` });
    shows.push("billable_default");
  }
  if (before.archived !== after.archived) {
    fields.push({ field: "", to: after.archived === 1 ? "archive" : "bring back (goes last in the order)" });
    shows.push("archived", "position");
  }
  return { item: { record, id, fields }, shows };
}

/**
 * One person's own rate for a work type: set (with the work type's rate beside it), changed, or cleared (the row is
 * archived). `who` is the person's safe label and `workType` the work type's row, found by the caller.
 */
export function clientRateItem(before: Row | null, after: Row, who: string, workType: { name: string; rate: number | null }): ConfigItem {
  const record = `Client rate for ${who}, work type ${quotedText(workType.name)}`;
  const id = String(after.id);
  const own = rateText(after.hourly_rate);
  const standard = workType.rate === null ? null : rateText(workType.rate);
  if (before === null) {
    const fields: Item["fields"] = [{ field: "", to: `set ${own} (${standard === null ? "the work type has no rate" : `the work type's rate is ${standard}`})` }];
    return { item: { record, id, fields }, shows: ["work_type_id", "contact_id", "hourly_rate", "archived"] };
  }
  const shows: string[] = [];
  const fields: Item["fields"] = [];
  if (before.hourly_rate !== after.hourly_rate) {
    fields.push({ field: "", to: `${rateText(before.hourly_rate)} -> ${own}` });
    shows.push("hourly_rate");
  }
  if (before.archived !== after.archived) {
    fields.push({ field: "", to: after.archived === 1 ? `clear (${standard === null ? "the work type has no rate" : `back to the work type's ${standard}`})` : "bring back" });
    shows.push("archived");
  }
  return { item: { record, id, fields }, shows };
}

/**
 * Characters that draw nothing, reorder text or look like a plain space: format and control characters (zero-width,
 * bidi overrides, tag characters that can spell out a hidden sentence), private-use and unassigned code points,
 * default-ignorable ones and odd spaces (the class `own-list.ts` refuses). Tab and line breaks are kept.
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\p{Z}]/gu;
const BRAILLE_BLANK = String.fromCodePoint(0x2800);

/**
 * The text with each hidden character written as a visible token, "[U+200B]", so what the owner reads on the board is
 * all that a yes writes. The stored document keeps the characters; this is only how the list shows them.
 */
export function namedHidden(text: string): string {
  return text.replace(HIDDEN, (char) => (char === " " || char === "\t" || char === "\n" ? char : token(char))).split(BRAILLE_BLANK).join(token(BRAILLE_BLANK));
}

/**
 * Free text as one quoted value ("Demo; kind won"), quotes and backslashes inside escaped, so text the AI chose can't
 * read as a second field, a second filter or the end of the value.
 */
export const quotedText = (text: string): string => JSON.stringify(namedHidden(text));

/**
 * A person a configuration change points at, by id: `"Pat Example" (ct_…)`, since the id is what is stored and two people
 * can share a name. `name` is labels.ts' contactName, which is already the id alone ("contact ct_…") for an outside name.
 */
export const personWithId = (id: string, name: string | undefined): string =>
  name === undefined || name.includes(id) ? namedHidden(name ?? id) : `${quotedText(name)} (${namedHidden(id)})`;

const token = (char: string) => `[U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}]`;

/** A line as the owner reads it: hidden characters named, and spaces and tabs at its end (the board doesn't show them). */
function lineText(text: string): string {
  const named = namedHidden(text);
  const visible = named.trimEnd();
  const end = named.slice(visible.length);
  if (end === "") return visible;
  const what = /^ +$/.test(end) ? `${end.length} ${end.length === 1 ? "space" : "spaces"}` : `${end.length} spaces or tabs`;
  return visible === "" ? `(blank line with ${what})` : `${visible} (ends with ${what})`;
}
