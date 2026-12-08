// No open task is ever on an archived deal (decision 0068): the writers that could put one there refuse with this.
import type { ContactRow, DealRow } from "../db/db.ts";
import { capitalize } from "./describe.ts";
import { UserError } from "./errors.ts";
import { dealLabel } from "./labels.ts";

/** Refuses a new open task on an archived deal. Safe labels only. */
export function refuseNewTaskOnArchivedDeal(deal: DealRow | null, contact: ContactRow | null): void {
  if (deal === null || deal.archived !== 1) return;
  const who = contact === null ? `Deal ${deal.id}` : dealLabel(deal, contact);
  throw new UserError(`${capitalize(who)} is archived, so it can't take a new task. Bring the deal back first.`);
}
