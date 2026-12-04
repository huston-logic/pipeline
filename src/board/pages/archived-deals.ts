// /pipeline/archived: every archived deal, newest archived first, at most 200, with a Bring back button on each row.
import { type ArchivedDealItem, listArchivedDeals } from "../../services/archived-deals.ts";
import type { PageContext } from "../context.ts";
import { type Html, html } from "../html.ts";
import { unarchiveDealForm } from "../lead-forms.ts";
import { renderPage } from "../layout.ts";
import { safeDealName } from "../move.ts";
import { contactLink, dealLink, empty, formatNumber } from "../parts.ts";
import { STATUS } from "../records.ts";
import { dataTable, type TableColumn } from "../table.ts";
import { countLine } from "../view-parts.ts";

export const ARCHIVED_DEALS_PATH = "/pipeline/archived";

export async function archivedDealsPage(ctx: PageContext): Promise<string> {
  const list = await listArchivedDeals(ctx.db);
  const columns: TableColumn<ArchivedDealItem>[] = [
    { key: "deal", header: "Deal", cell: (deal) => dealLink(deal.id, deal.title, deal.untrusted_fields.includes("title")) },
    { key: "person", header: "Person", cell: (deal) => contactLink(deal.contactId, deal.contactName, deal.untrusted_fields.includes("contactName")) },
    { key: "stage", header: "Stage", cell: (deal) => deal.stageLabel },
    { key: "status", header: "Status", cell: (deal) => STATUS[deal.status] },
    { key: "value", header: "Value", cell: (deal) => (deal.value === null ? "Not set" : formatNumber(deal.value)) },
    {
      key: "bring-back",
      header: "Bring back",
      cell: (deal) => unarchiveDealForm({ id: deal.id, name: safeDealName(deal.id, deal.title, deal.untrusted_fields.includes("title")) }, ctx),
    },
  ];
  const body: Html =
    list.total === 0
      ? html`<p class="lede">Deals you archive show up here, and you can bring them back.</p>
${empty("No archived deals.")}`
      : html`<p class="lede">Deals you archived, newest first. ${countLine(list.items.length, list.total, "deal", "deals")}</p>
${dataTable({ label: "Archived deals", caption: "Archived deals, newest first", columns, rows: list.items })}`;
  return renderPage({
    region: true,
    title: "Archived deals",
    description: "Deals you archived, newest first, with a button to bring each one back.",
    current: "/pipeline",
    frame: ctx,
    body: html`<h1>Archived deals</h1>
<p class="search-clear"><a href="/pipeline">Back to deals</a></p>
${body}`,
  });
}
