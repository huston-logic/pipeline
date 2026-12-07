// A campaign draft in a proposal list (decision 0071), shown from the rows the plan writes: the campaigns row and its
// step 1 together, as one item. Free text is quoted with hidden characters named; the body is shown whole when new and
// as exactly the lines that change when edited.
import type { Row } from "./change.ts";
import { contactName } from "./labels.ts";
import { readerOf, type Reader } from "./memo.ts";
import { changedLines, namedHidden, quotedText } from "./proposal-config-text.ts";
import type { Item } from "./proposal-text.ts";
import type { StatusLabels } from "./status-labels.ts";
import { formatLocal } from "../time.ts";

const PEOPLE_READ = 500;

/**
 * Who an audience (its stored JSON) reaches, in words: a status label, a quoted view name, or every person by name.
 * A view and each person carry their id too, since the id is what is stored and two can share a name.
 */
export async function audienceText(src: Reader, labels: StatusLabels, json: string): Promise<string> {
  const audience = JSON.parse(json) as { kind: string; status?: string; view?: string; people?: string[] };
  const { db } = readerOf(src);
  if (audience.kind === "status") return `people with person status ${namedHidden(labels.status(String(audience.status)))}`;
  if (audience.kind === "view") {
    const name = await db.prepare("SELECT name FROM views WHERE id = ?").bind(String(audience.view)).first<string>("name");
    return name === null ? `view ${namedHidden(String(audience.view))}` : `view ${quotedText(name)} (${namedHidden(String(audience.view))})`;
  }
  const ids = (audience.people ?? []).slice(0, PEOPLE_READ);
  const found = await db
    .prepare("SELECT id, name, untrusted_fields FROM contacts WHERE id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(ids))
    .all<{ id: string; name: string; untrusted_fields: string | null }>();
  const names = new Map(found.results.map((row) => [row.id, contactName(row)]));
  const shown = ids
    .map((id) => {
      const name = names.get(id);
      return name === undefined || name.includes(id) ? namedHidden(name ?? id) : `${quotedText(name)} (${namedHidden(id)})`;
    })
    .join(", ");
  return `${ids.length} ${ids.length === 1 ? "person" : "people"}: ${shown}`;
}

/** The campaign's rows as the plan writes them: its step 1 row changes only when the step's own values do. */
export interface CampaignChange {
  before: Row | null;
  after: Row;
  stepBefore: Row | null;
  stepAfter: Row | null;
}

const buttonText = (step: Row): string =>
  step.button_label === null ? "none" : `${quotedText(String(step.button_label))} linking to ${quotedText(String(step.button_url))}`;

const sendText = (at: unknown, tz: string): string => (typeof at === "string" ? formatLocal(at, tz) : "none");

/** An item, and the columns of the campaigns row and of its step row that it shows. */
export interface CampaignItem {
  item: Item;
  shows: string[];
  stepShows: string[];
}

/**
 * `audience` is `audienceText` of the stored audience after, and before when it changed (null otherwise). A new draft's
 * status, archived flag, step position, delay and stop rule are the same on every draft, so they are shown by the
 * record being "Campaign draft" (quiet columns); a new draft has no send time, approval or error to show.
 */
export function campaignItem(change: CampaignChange, audience: { before: string | null; after: string | null }, tz: string): CampaignItem {
  const { before, after, stepBefore, stepAfter } = change;
  const record = `Campaign draft ${quotedText(String((before ?? after).name))}`;
  const id = String(after.id);
  const fields: Item["fields"] = [];
  if (before === null) {
    if (stepAfter === null) throw new Error("A new campaign draft is written with its step.");
    fields.push({ field: "to", to: audience.after ?? "" }, { field: "subject", to: quotedText(String(stepAfter.subject)) });
    if (stepAfter.button_label !== null) fields.push({ field: "button", to: buttonText(stepAfter) });
    fields.push({ field: "first-name fallback", to: quotedText(String(after.first_name_fallback)) });
    if (after.suggested_send_at !== null) fields.push({ field: "suggested send", to: sendText(after.suggested_send_at, tz) });
    fields.push({ field: "body", to: namedHidden(String(stepAfter.body)) });
    return {
      item: { record, id, fields },
      shows: ["name", "audience", "first_name_fallback", "suggested_send_at", "status", "archived"],
      stepShows: ["campaign_id", "position", "subject", "body", "button_label", "button_url", "delay_days", "stop_when"],
    };
  }
  const shows: string[] = [];
  const stepShows: string[] = [];
  let lines: string[] | undefined;
  if (before.name !== after.name) {
    fields.push({ field: "name", from: quotedText(String(before.name)), to: quotedText(String(after.name)) });
    shows.push("name");
  }
  if (audience.after !== null) {
    fields.push({ field: "to", from: audience.before ?? "", to: audience.after });
    shows.push("audience");
  }
  if (stepBefore !== null && stepAfter !== null) {
    if (stepBefore.subject !== stepAfter.subject) {
      fields.push({ field: "subject", from: quotedText(String(stepBefore.subject)), to: quotedText(String(stepAfter.subject)) });
      stepShows.push("subject");
    }
    if (stepBefore.button_label !== stepAfter.button_label || stepBefore.button_url !== stepAfter.button_url) {
      fields.push({ field: "button", from: buttonText(stepBefore), to: buttonText(stepAfter) });
      stepShows.push("button_label", "button_url");
    }
    if (stepBefore.body !== stepAfter.body) {
      fields.push({ field: "", to: "body changed (lines below)" });
      lines = changedLines(String(stepBefore.body), String(stepAfter.body));
      stepShows.push("body");
    }
  }
  if (before.first_name_fallback !== after.first_name_fallback) {
    fields.push({ field: "first-name fallback", from: quotedText(String(before.first_name_fallback)), to: quotedText(String(after.first_name_fallback)) });
    shows.push("first_name_fallback");
  }
  if (before.suggested_send_at !== after.suggested_send_at) {
    fields.push({ field: "suggested send", from: sendText(before.suggested_send_at, tz), to: sendText(after.suggested_send_at, tz) });
    shows.push("suggested_send_at");
  }
  return { item: { record, id, fields, ...(lines === undefined ? {} : { lines }) }, shows, stepShows };
}
