// archive_deal (board only, no MCP tool): a deal of any stage or status is archived, its status kept, and its open
// tasks move to the person so none drop out of Today with it. Done tasks, the person's status and any project stay.
import type { TaskRow } from "../db/db.ts";
import { type ChangeResult, commitChange, type Ctx, type RowChange, updatedRow } from "./change.ts";
import { dealNoun } from "./deal-row.ts";
import { capitalize } from "./describe.ts";
import { UserError } from "./errors.ts";
import { contactName, dealTitle } from "./labels.ts";
import { findDealWithOwner, withPlanned } from "./lookup.ts";

export async function archiveDeal(ctx: Ctx, dealRef: string): Promise<ChangeResult & { dealId: string }> {
  const { deal, contact } = await findDealWithOwner(ctx, dealRef);
  if (deal.archived === 1) throw new UserError(`${capitalize(dealTitle(deal))} is archived already. Nothing to do.`);

  const changes: RowChange[] = [{ table: "deals", id: deal.id, before: deal, after: updatedRow(deal, { archived: 1 }, ctx.now) }];
  const found = await ctx.db
    .prepare("SELECT * FROM tasks WHERE deal_id = ? AND done_at IS NULL ORDER BY created_at, id")
    .bind(deal.id)
    .all<TaskRow>();
  const open = withPlanned(ctx, "tasks", found.results, (row) => row.deal_id === deal.id && row.done_at === null);
  for (const task of open) {
    const moved = updatedRow(task, { deal_id: null, contact_id: contact.id }, ctx.now);
    changes.push({ table: "tasks", id: task.id, before: task, after: moved });
  }
  const n = open.length;
  const moves = n === 0 ? "" : `; moved ${n} open ${n === 1 ? "task" : "tasks"} to ${contactName(contact)}`;
  const result = await commitChange(ctx, {
    target: { table: "deals", id: deal.id },
    summary: `Archived ${dealNoun(deal)}${moves}`,
    changes,
  });
  return { ...result, dealId: deal.id };
}
