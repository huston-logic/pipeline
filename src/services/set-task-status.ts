// set_task_status: moves a task between Not started, In progress, Blocked, Archived and Completed (decision for run 15).
import type { TaskRow } from "../db/db.ts";
import { TASK_STATUS_LABELS, type TaskStatus, taskStatusOf } from "../db/task-status.ts";
import { type ChangeResult, commitChange, type Ctx, type RowChange, updatedRow } from "./change.ts";
import { capitalize } from "./describe.ts";
import { UserError } from "./errors.ts";
import { dealById, taskById } from "./lookup.ts";
import { settingsRow } from "./memo.ts";
import { descendants } from "./subtasks.ts";
import { blockedReason, taskStatusPatch } from "./task-status.ts";
import { findTask, planFinish, taskName } from "./tasks.ts";

export interface SetTaskStatusInput {
  status: TaskStatus;
  /** Only with Blocked. Left out keeps the current reason while staying Blocked; null clears it. */
  blockedReason?: string | null;
  /** What to do with open sub-tasks when completing: finish them too, or leave them open. */
  subTasks?: "complete" | "leave";
}

export interface StatusPlan {
  /** The task's row first, then each sub-task a completion finishes too. */
  changes: RowChange[];
  /** The change line: never the reason's text. It is always the owner's (only the board and an owner-approved update_task write it), but summaries stay free of free text. */
  summary: string;
  /** The same in words for an edit's summary ("status Blocked, with a reason"). */
  parts: string[];
}

/** Reopening a task under an archived ancestor would leave an open task the project page cannot show. */
async function refuseUnderArchived(ctx: Ctx, task: TaskRow, described: string): Promise<void> {
  const seen = new Set<string>([task.id]);
  let parentId = task.parent_id;
  while (parentId != null && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = await taskById(ctx, parentId);
    if (!parent) return;
    if (parent.status === "archived") {
      throw new UserError(`${capitalize(described)} is under an archived task. Set that task to Not started or In progress first.`);
    }
    parentId = parent.parent_id;
  }
}

/**
 * What setting the status changes, or null when the task already has that status and reason. Refuses what the status
 * rules refuse; reads sub-tasks through ctx, so a proposal sees the rows its earlier actions plan.
 */
export async function planStatus(ctx: Ctx, before: TaskRow, described: string, input: SetTaskStatusInput): Promise<StatusPlan | null> {
  if (input.status === "completed") {
    if (input.blockedReason !== undefined && blockedReason(input.blockedReason) !== null) {
      throw new UserError("A blocked reason goes with the Blocked status only.");
    }
    const plan = await planFinish(ctx, before, described, { subTasks: input.subTasks }, true);
    return { changes: plan.changes, summary: plan.summary, parts: [`completed${plan.kids === 0 ? "" : ` with ${plan.kids} sub-task${plan.kids === 1 ? "" : "s"}`}`] };
  }
  const patch = taskStatusPatch(before, input.status, input.blockedReason, ctx.now);
  const sameReason = (patch.blocked_reason ?? null) === (before.blocked_reason ?? null);
  if (taskStatusOf(before) === input.status && sameReason) return null;
  if (input.status === "archived" && (await settingsRow(ctx)).projects === 1) {
    const open = (await descendants(ctx, before.id)).filter((kid) => kid.done_at === null);
    if (open.length > 0) {
      throw new UserError(`${capitalize(described)} has ${open.length} open sub-task${open.length === 1 ? "" : "s"}. Archive or finish them first.`);
    }
  }
  if (before.done_at !== null && input.status !== "archived") {
    await refuseUnderArchived(ctx, before, described);
    const deal = before.deal_id === null ? null : await dealById(ctx, before.deal_id);
    if (deal?.archived === 1) throw new UserError(`${capitalize(taskName(before))} is on an archived deal. Bring the deal back first.`);
  }
  const label = TASK_STATUS_LABELS[input.status];
  const stays = taskStatusOf(before) === input.status;
  const reason = patch.blocked_reason === null ? "" : ", with a reason";
  const reasonPart = patch.blocked_reason === null ? "blocked reason cleared" : "blocked reason changed";
  return {
    changes: [{ table: "tasks", id: before.id, before, after: updatedRow(before, patch, ctx.now) }],
    summary: stays ? `Updated ${described}: ${reasonPart}` : `Set ${described} to ${label}${reason}`,
    parts: stays ? [reasonPart] : [`status ${label}${reason}`],
  };
}

export async function setTaskStatus(ctx: Ctx, ref: string, input: SetTaskStatusInput): Promise<ChangeResult & { taskId: string }> {
  const { task: before, described } = await findTask(ctx, ref);
  const plan = await planStatus(ctx, before, described, input);
  if (plan === null) {
    throw new UserError(`Nothing to change on ${described}: it is already ${TASK_STATUS_LABELS[input.status]}.`);
  }
  const result = await commitChange(ctx, { target: { table: "tasks", id: before.id }, summary: plan.summary, changes: plan.changes });
  return { ...result, taskId: before.id };
}
