// The one place that decides a task's status, done_at and blocked reason together (migration 0030). done_at is when the
// task was closed: Completed and Archived have it, Not started, In progress and Blocked do not.
import type { TaskRow } from "../db/db.ts";
import { CLOSED_TASK_STATUSES, type TaskStatus } from "../db/task-status.ts";
import { UserError } from "./errors.ts";
import { clean } from "./input.ts";

export const BLOCKED_REASON_MAX = 500;

/** A blocked reason: trimmed, one line, 1 to 500 characters; null when empty. */
export function blockedReason(value: string | null | undefined): string | null {
  const text = clean(value);
  if (text === null) return null;
  if (/[\r\n]/.test(text)) throw new UserError("A blocked reason is one line. Leave out the line breaks.");
  if ([...text].length > BLOCKED_REASON_MAX) throw new UserError("A blocked reason holds at most 500 characters.");
  return text;
}

/**
 * The status, done_at and blocked_reason a task has after it is set to `status`. A closed status keeps the done_at of a
 * task that is already closed and otherwise uses `now`; an open status clears it. The reason goes with Blocked only:
 * left out (undefined) while staying Blocked it is kept, and given with any other status it is refused.
 */
export function taskStatusPatch(
  before: TaskRow | null,
  status: TaskStatus,
  reason: string | null | undefined,
  now: Date,
): Pick<TaskRow, "status" | "done_at" | "blocked_reason"> {
  const given = blockedReason(reason);
  if (status !== "blocked" && given !== null) throw new UserError("A blocked reason goes with the Blocked status only.");
  const closed = (CLOSED_TASK_STATUSES as readonly string[]).includes(status);
  const stays = before?.status === "blocked" && reason === undefined;
  return {
    status,
    done_at: closed ? (before?.done_at ?? now.toISOString()) : null,
    blocked_reason: status === "blocked" ? (stays ? (before?.blocked_reason ?? null) : given) : null,
  };
}
