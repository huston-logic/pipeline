// set_task_status: moves a task between Not started, In progress, Blocked, Archived and Completed (decision for run 15).
import { TASK_STATUS_LABELS, type TaskStatus, taskStatusOf } from "../db/task-status.ts";
import { type ChangeResult, commitChange, type Ctx, updatedRow } from "./change.ts";
import { capitalize, short } from "./describe.ts";
import { UserError } from "./errors.ts";
import { settingsRow } from "./memo.ts";
import { descendants } from "./subtasks.ts";
import { blockedReason, taskStatusPatch } from "./task-status.ts";
import { findTask, finishTask } from "./tasks.ts";

const SUMMARY_REASON_MAX = 80;

export interface SetTaskStatusInput {
  status: TaskStatus;
  /** Only with Blocked. Left out keeps the current reason while staying Blocked; null clears it. */
  blockedReason?: string | null;
  /** What to do with open sub-tasks when completing: finish them too, or leave them open. */
  subTasks?: "complete" | "leave";
}

export async function setTaskStatus(ctx: Ctx, ref: string, input: SetTaskStatusInput): Promise<ChangeResult & { taskId: string }> {
  const { task: before, described } = await findTask(ctx, ref);
  const current = taskStatusOf(before);
  if (input.status === "completed") {
    if (input.blockedReason !== undefined && blockedReason(input.blockedReason) !== null) {
      throw new UserError("A blocked reason goes with the Blocked status only.");
    }
    return finishTask(ctx, ref, { subTasks: input.subTasks }, true);
  }
  const patch = taskStatusPatch(before, input.status, input.blockedReason, ctx.now);
  if (current === input.status && (patch.blocked_reason ?? null) === (before.blocked_reason ?? null)) {
    throw new UserError(`Nothing to change on ${described}: it is already ${TASK_STATUS_LABELS[input.status]}.`);
  }
  if (input.status === "archived" && (await settingsRow(ctx)).projects === 1) {
    const open = (await descendants(ctx, before.id)).filter((kid) => kid.done_at === null);
    if (open.length > 0) {
      throw new UserError(`${capitalize(described)} has ${open.length} open sub-task${open.length === 1 ? "" : "s"}. Archive or finish them first.`);
    }
  }
  const reason = patch.blocked_reason ? `: ${short(patch.blocked_reason, SUMMARY_REASON_MAX)}` : "";
  const result = await commitChange(ctx, {
    target: { table: "tasks", id: before.id },
    summary: `Set ${described} to ${TASK_STATUS_LABELS[input.status]}${reason}`,
    changes: [{ table: "tasks", id: before.id, before, after: updatedRow(before, patch, ctx.now) }],
  });
  return { ...result, taskId: before.id };
}
