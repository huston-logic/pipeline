// update_task: the AI app's one action to change a task's status, blocked reason, title, description or due date. It
// is a proposal action only (no tool of its own) and writes one change, so one Undo puts everything back. The status
// is applied first, then the edits, so one action can reopen a closed task and edit it.
import { CLOSED_TASK_STATUSES, type TaskStatus, taskStatusOf } from "../db/task-status.ts";
import { type ChangeResult, commitChange, type Ctx, type RowChange, updatedRow } from "./change.ts";
import { UserError } from "./errors.ts";
import { planStatus } from "./set-task-status.ts";
import { closedRefusal, findTask, taskEditSet, taskName } from "./tasks.ts";

export interface UpdateTaskInput {
  title?: string;
  description?: string | null;
  dueAt?: string | null;
  status?: TaskStatus;
  /** Left out keeps the current reason; null clears it. Only with Blocked. */
  blockedReason?: string | null;
  subTasks?: "complete" | "leave";
}

export async function updateTaskFields(ctx: Ctx, ref: string, input: UpdateTaskInput): Promise<ChangeResult & { taskId: string }> {
  const { task: before, described } = await findTask(ctx, ref);
  const edits = { title: input.title, description: input.description, dueAt: input.dueAt };
  const wantsEdit = Object.values(edits).some((value) => value !== undefined);
  if (!wantsEdit && input.status === undefined && input.blockedReason === undefined) {
    throw new UserError("Say what to change: status, blockedReason, title, description or dueAt.");
  }
  // A reason alone is a change of the reason on a task that stays as it is.
  const status = input.status ?? (input.blockedReason === undefined ? undefined : taskStatusOf(before));
  const plan = status === undefined ? null : await planStatus(ctx, before, described, { status, blockedReason: input.blockedReason, subTasks: input.subTasks });
  const closedAfter = (CLOSED_TASK_STATUSES as readonly string[]).includes(status ?? taskStatusOf(before));
  if (wantsEdit && before.done_at !== null && closedAfter) throw closedRefusal(before);
  if (plan === null && status !== undefined && !wantsEdit) {
    throw new UserError(`Nothing to change on ${described}: it already has that status and reason.`);
  }
  const { set, parts } = wantsEdit ? await taskEditSet(ctx, before, edits) : { set: {}, parts: [] };
  if (wantsEdit && parts.length === 0 && plan === null) {
    throw new UserError(`Nothing to change on ${taskName(before)}: every value you gave is already set.`);
  }
  const changes: RowChange[] = plan?.changes ?? [{ table: "tasks", id: before.id, before, after: updatedRow(before, {}, ctx.now) }];
  const first = changes[0];
  if (first?.after) first.after = { ...first.after, ...set };
  const named = first?.after ? taskName(first.after as unknown as typeof before) : taskName(before);
  const result = await commitChange(ctx, {
    target: { table: "tasks", id: before.id },
    summary: `Updated ${named}: ${[...(plan?.parts ?? []), ...parts].join(", ")}`,
    changes,
  });
  return { ...result, taskId: before.id };
}
