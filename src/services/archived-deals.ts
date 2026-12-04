// The archived deals list (the board's Archived deals page): newest archived first, at most ARCHIVED_DEALS_LIMIT, with
// the total. Never writes. An archive sets the deal's updated_at, so that is the order. Outside values are listed in
// each item's untrusted_fields.
import type { Db, DealRow, DealStatus } from "../db/db.ts";
import { untrustedFields } from "./labels.ts";

export const ARCHIVED_DEALS_LIMIT = 200;

export interface ArchivedDealItem {
  id: string;
  title: string;
  contactId: string;
  contactName: string;
  stageLabel: string;
  status: DealStatus;
  value: number | null;
  untrusted_fields: ("title" | "contactName")[];
}

export interface ArchivedDeals {
  items: ArchivedDealItem[];
  /** How many are archived, before the limit. */
  total: number;
}

type Row = DealRow & { contact_name: string; contact_untrusted: string; stage_label: string; total: number };

export async function listArchivedDeals(db: Db): Promise<ArchivedDeals> {
  const found = await db
    .prepare(
      `SELECT d.*, c.name AS contact_name, c.untrusted_fields AS contact_untrusted, s.label AS stage_label, COUNT(*) OVER () AS total
       FROM deals d JOIN contacts c ON c.id = d.contact_id JOIN stages s ON s.key = d.stage_key
       WHERE d.archived = 1
       ORDER BY d.updated_at DESC, d.id
       LIMIT ?`,
    )
    .bind(ARCHIVED_DEALS_LIMIT)
    .all<Row>();
  const items = found.results.map((row): ArchivedDealItem => {
    const outside: ArchivedDealItem["untrusted_fields"] = [];
    if (untrustedFields(row).has("title")) outside.push("title");
    if (untrustedFields({ untrusted_fields: row.contact_untrusted }).has("name")) outside.push("contactName");
    return {
      id: row.id,
      title: row.title,
      contactId: row.contact_id,
      contactName: row.contact_name,
      stageLabel: row.stage_label,
      status: row.status,
      value: row.value,
      untrusted_fields: outside,
    };
  });
  return { items, total: found.results[0]?.total ?? 0 };
}
