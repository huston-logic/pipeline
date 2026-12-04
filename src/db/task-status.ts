// Task statuses (migration 0030). The keys are stored and the labels are fixed: an owner cannot rename them.
// Import-free so the board, the services and the scripts can all use it.

export const TASK_STATUSES = ["not_started", "in_progress", "blocked", "archived", "completed"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

/** The statuses whose tasks are closed: they have a done_at, so every open-task read leaves them out. */
export const CLOSED_TASK_STATUSES: readonly TaskStatus[] = ["completed", "archived"];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  blocked: "Blocked",
  archived: "Archived",
  completed: "Completed",
};

export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
}

/**
 * A task's status: the stored one, or, for a row with none (an audit snapshot from before migration 0030), the one
 * its done_at implies.
 */
export function taskStatusOf(row: { status?: unknown; done_at?: unknown }): TaskStatus {
  if (isTaskStatus(row.status)) return row.status;
  return row.done_at === null || row.done_at === undefined ? "not_started" : "completed";
}
