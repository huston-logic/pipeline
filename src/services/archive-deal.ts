// archive_deal (a board button and a proposal action, no MCP tool of its own): a deal of any stage or status is archived, its status kept, and its open
// tasks move to the person so none drop out of Today with it. Done tasks, the person's status and any project stay.
import { type ChangeResult, commitChange, type Ctx, type RowChange, updatedRow } from "./change.ts";
import { dealNoun } from "./deal-row.ts";
import { capitalize } from "./describe.ts";
import { UserError } from "./errors.ts";
import { contactName, dealTitle } from "./labels.ts";
import { qualifyIfLead } from "./lead-change.ts";
import { LEAD_STATUS_LABELS } from "./lead-status.ts";
import { dealWithOwnerAndTasks, findDealWithOwner, openTasksOfDeal } from "./lookup.ts";
import { stageRows } from "./memo.ts";

export async function archiveDeal(ctx: Ctx, dealRef: string): Promise<ChangeResult & { dealId: string }> {
  // In a proposal the deal, its person and its open tasks come in one D1 batch (the 40-call budget, decision 0044).
  const batched = ctx.plan === undefined ? null : await dealWithOwnerAndTasks(ctx, dealRef.trim());
  const { deal, contact } = batched?.contact ? { deal: batched.deal, contact: batched.contact } : await findDealWithOwner(ctx, dealRef);
  if (deal.archived === 1) throw new UserError(`${capitalize(dealTitle(deal))} is archived already. Nothing to do.`);

  const changes: RowChange[] = [{ table: "deals", id: deal.id, before: deal, after: updatedRow(deal, { archived: 1 }, ctx.now) }];
  const open = batched?.contact ? batched.tasks : await openTasksOfDeal(ctx, deal.id);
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

/**
 * unarchive_deal (a proposal action; decision 0067's follow-up): an archived deal comes back with its stage and status.
 * Its tasks stay with the person. A reopened open deal gives an unqualified lead a deal, so they are Qualified in the
 * same change, as update_deal does when it reopens one.
 */
export async function unarchiveDeal(ctx: Ctx, dealRef: string): Promise<ChangeResult & { dealId: string }> {
  const { deal, contact } = await findDealWithOwner(ctx, dealRef);
  if (deal.archived !== 1) throw new UserError(`${capitalize(dealTitle(deal))} isn't archived. Nothing to do.`);

  const who = contactName(contact);
  if (contact.archived === 1) {
    throw new UserError(`${capitalize(who)} is archived, so ${dealTitle(deal)} can't be brought back. Bring them back first.`);
  }
  if (deal.status === "open") {
    const stage = (await stageRows(ctx, { includeArchived: true })).find((s) => s.key === deal.stage_key);
    if (stage?.archived === 1) {
      throw new UserError(
        `${capitalize(dealTitle(deal))}'s stage ${stage.label} is archived. Bring the stage back first, then bring the deal back.`,
      );
    }
  }
  const changes: RowChange[] = [{ table: "deals", id: deal.id, before: deal, after: updatedRow(deal, { archived: 0 }, ctx.now) }];
  const qualified = deal.status === "open" ? qualifyIfLead(contact, ctx.now) : null;
  if (qualified !== null) changes.push(qualified);
  const person = qualified === null ? "" : `; ${contactName(contact)} is now ${LEAD_STATUS_LABELS.qualified}`;
  const result = await commitChange(ctx, {
    target: { table: "deals", id: deal.id },
    summary: `Brought back ${dealNoun(deal)}${person}`,
    changes,
  });
  return { ...result, dealId: deal.id };
}
