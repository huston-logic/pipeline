// add_task, complete_task and snooze_task.
import type { ContactRow, DealRow, ProjectRow, TaskRow } from "../db/db.ts";
import { TASK_STATUS_LABELS, taskStatusOf } from "../db/task-status.ts";
import { newId } from "../ids.ts";
import { formatLocal, parseWhen } from "../time.ts";
import { type ChangeResult, commitChange, type Ctx, type Row, type RowChange, updatedRow } from "./change.ts";
import { refuseNewTaskOnArchivedDeal } from "./archived-deal-guard.ts";
import { capitalize, rowLabel } from "./describe.ts";
import { UserError } from "./errors.ts";
import { clean, taskDescription, whenOrNull } from "./input.ts";
import { contactName, dealLabel, projectLabel, untrustedFields } from "./labels.ts";
import { findSubject, nextPosition, ownerTimezone, projectById, type Source, taskById, taskWithLinks } from "./lookup.ts";
import { settingsRow } from "./memo.ts";
import { projectSubject } from "./project-links.ts";
import { descendants, parentLinks } from "./subtasks.ts";
import { taskStatusPatch } from "./task-status.ts";

export interface TaskInput {
  /** Deal id, title or contact name. */
  dealId?: string;
  /** Contact id or name. */
  contactId?: string;
  /** Project id or exact name: the task is the project's and its person's, with no deal. */
  project?: string;
  /** A task id: the new task goes under it (sub-task); the parent must be an open task on a live project. */
  parent?: string;
  title: string;
  /** Steps and detail, at most 10,000 characters; line breaks are kept. */
  description?: string;
  dueAt?: string;
}

/** Who a task is for, as summaries name them: a project and its person, a deal and its person, a person, or null for a task of no one's. */
function forWhomOf(deal: DealRow | null, contact: ContactRow | null, project: ProjectRow | null = null): string | null {
  if (project) return projectLabel(project, contact);
  if (deal && contact) return dealLabel(deal, contact);
  return contact ? contactName(contact) : null;
}

const forText = (who: string | null) => (who === null ? "" : ` for ${who}`);

/** Adds a task on a deal, a contact, or neither (a standalone task, decision 0046). */
export async function addTask(ctx: Ctx, input: TaskInput): Promise<ChangeResult & { taskId: string }> {
  const title = clean(input.title);
  if (title === null) throw new UserError("A task needs a title. Say in a few words what to do.");
  const description = taskDescription(input.description);
  const tz = await ownerTimezone(ctx);
  const dueAt = whenOrNull(input.dueAt ?? null, tz);
  let parent: TaskRow | null = null;
  let where: { deal: DealRow | null; contact: ContactRow | null; project: ProjectRow | null };
  if (input.parent !== undefined) {
    const found = await parentLinks(ctx, input.parent, { project: input.project, dealId: input.dealId, contactId: input.contactId });
    parent = found.parent;
    where = { deal: null, ...found.links };
  } else if (input.project === undefined) {
    where = { ...(await findSubject(ctx, input, { optional: true })), project: null };
    refuseNewTaskOnArchivedDeal(where.deal, where.contact);
  } else {
    where = { deal: null, ...(await projectSubject(ctx, input.project, input)) };
  }
  const { deal, contact, project } = where;
  const now = ctx.now.toISOString();

  const task: TaskRow = {
    id: newId("tk"),
    deal_id: deal?.id ?? null,
    contact_id: contact?.id ?? null,
    project_id: project?.id ?? null,
    parent_id: parent?.id ?? null,
    position: project === null ? null : await nextPosition(ctx, project.id, parent?.id ?? null),
    title,
    description,
    due_at: dueAt,
    ...taskStatusPatch(null, "not_started", undefined, ctx.now),
    snoozed_until: null,
    source: "owner",
    untrusted_fields: "[]",
    version: 1,
    created_at: now,
    updated_at: now,
  };
  const due = dueAt === null ? "" : `, due ${formatLocal(dueAt, tz)}`;
  const result = await commitChange(ctx, {
    target: { table: "tasks", id: task.id },
    summary: `Added task "${title}"${forText(forWhomOf(deal, contact, project))}${due}`,
    changes: [{ table: "tasks", id: task.id, before: null, after: task }],
  });
  return { ...result, taskId: task.id };
}

/**
 * Edits a task's title, due time or description (the board only, tool update_task). Only the fields given change; null
 * clears a due time or a description. An edited field is the owner's text from then on, so it leaves untrusted_fields.
 */
export async function updateTask(
  ctx: Ctx,
  id: string,
  patch: { title?: string; dueAt?: string | null; description?: string | null },
): Promise<ChangeResult & { taskId: string }> {
  const ref = id.trim();
  const before = ref === "" ? null : await taskById(ctx, ref);
  if (!before) throw new UserError(`No task "${ref}". Use whats_due or get_deal to find the task's id.`);
  if (before.done_at !== null) throw closedRefusal(before);
  const { set, parts } = await taskEditSet(ctx, before, patch);
  if (parts.length === 0) throw new UserError(`Nothing to change on ${taskName(before)}: every value you gave is already set.`);
  const after = updatedRow(before, set, ctx.now);
  const result = await commitChange(ctx, {
    target: { table: "tasks", id: before.id },
    summary: `Updated ${taskName(after)}: ${parts.join(", ")}`,
    changes: [{ table: "tasks", id: before.id, before, after }],
  });
  return { ...result, taskId: before.id };
}

/** The refusal for editing a closed task. */
export function closedRefusal(before: TaskRow): UserError {
  const label = TASK_STATUS_LABELS[taskStatusOf(before)];
  return new UserError(`This task is ${label}. Set its status to Not started or In progress before editing it.`);
}

/** The columns an edit changes and a word for each (empty when every value given is already set). */
export async function taskEditSet(
  ctx: Ctx,
  before: TaskRow,
  patch: { title?: string; dueAt?: string | null; description?: string | null },
): Promise<{ set: Partial<TaskRow>; parts: string[] }> {
  const tz = await ownerTimezone(ctx);
  const set: Partial<TaskRow> = {};
  const parts: string[] = [];
  if (patch.title !== undefined) {
    const title = clean(patch.title);
    if (title === null) throw new UserError("A task needs a title. Say in a few words what to do.");
    if (title !== before.title) {
      set.title = title;
      parts.push("title changed");
    }
  }
  if (patch.dueAt !== undefined) {
    const dueAt = whenOrNull(patch.dueAt, tz);
    if (dueAt !== before.due_at) {
      set.due_at = dueAt;
      parts.push(dueAt === null ? "due date cleared" : `due ${formatLocal(dueAt, tz)}`);
    }
  }
  if (patch.description !== undefined) {
    const description = taskDescription(patch.description);
    if (description !== (before.description ?? null)) {
      set.description = description;
      parts.push(description === null ? "description cleared" : "description changed");
    }
  }
  const edited = [...(set.title === undefined ? [] : ["title"]), ...(set.description === undefined ? [] : ["description"])];
  if (edited.length > 0) {
    const kept = [...untrustedFields(before)].filter((field) => !edited.includes(field));
    set.untrusted_fields = JSON.stringify(kept);
  }
  return { set, parts };
}

/** task "Call back", or task tk_… when the title came from outside. */
export const taskName = (task: TaskRow) => rowLabel("tasks", task as Row);

/**
 * The task with what describes it: "task \"Call back\" for \"Website refresh\" (Pat Example)", each part safe on its
 * own; a standalone task is its name alone.
 */
export async function findTask(src: Source, ref: string): Promise<{ task: TaskRow; described: string }> {
  const id = ref.trim();
  if (id === "") throw new UserError("Say which task: give its id (tk_...) from whats_due or get_deal.");
  const found = await taskWithLinks(src, id);
  if (!found) throw new UserError(`No task "${id}". Use whats_due or get_deal to find the task's id.`);
  const project = found.task.project_id ? await projectById(src, found.task.project_id) : null;
  return { task: found.task, described: `${taskName(found.task)}${forText(forWhomOf(found.deal, found.contact, project))}` };
}

const subTaskCount = (n: number) => `${n} sub-task${n === 1 ? "" : "s"}`;

/** Marks a task done. With open sub-tasks the caller must say `subTasks`: "complete" finishes them in the same change. */
export function completeTask(
  ctx: Ctx,
  ref: string,
  options: { subTasks?: "complete" | "leave" | undefined } = {},
): Promise<ChangeResult & { taskId: string }> {
  return finishTask(ctx, ref, options, false);
}

/** completeTask's one path; `fromArchived` lets Set status complete an Archived task, which completeTask refuses as done. */
export async function finishTask(
  ctx: Ctx,
  ref: string,
  options: { subTasks?: "complete" | "leave" | undefined },
  fromArchived: boolean,
): Promise<ChangeResult & { taskId: string }> {
  const { task: before, described } = await findTask(ctx, ref);
  const plan = await planFinish(ctx, before, described, options, fromArchived);
  const result = await commitChange(ctx, { target: { table: "tasks", id: before.id }, summary: plan.summary, changes: plan.changes });
  return { ...result, taskId: before.id };
}

/** What finishing a task changes: its row first, then each open sub-task it finishes too. */
export async function planFinish(
  ctx: Ctx,
  before: TaskRow,
  described: string,
  options: { subTasks?: "complete" | "leave" | undefined },
  fromArchived: boolean,
): Promise<{ changes: RowChange[]; summary: string; kids: number }> {
  if (before.done_at !== null && !(fromArchived && taskStatusOf(before) === "archived")) {
    const tz = await ownerTimezone(ctx);
    const state = taskStatusOf(before) === "archived" ? "Archived" : "Completed";
    throw new UserError(`${capitalize(taskName(before))} is ${state} (${formatLocal(before.done_at, tz)}). Nothing to do.`);
  }
  // Sub-tasks belong to projects: while they are off a task has none to ask about.
  const kids = (await settingsRow(ctx)).projects === 1 ? await descendants(ctx, before.id) : [];
  const open = kids.filter((kid) => kid.done_at === null);
  if (open.length > 0 && options.subTasks === undefined) {
    throw new UserError(
      `${capitalize(described)} has ${open.length} open ${open.length === 1 ? "sub-task" : "sub-tasks"}. Send subTasks "complete" to finish them too, or "leave" to keep them open.`,
    );
  }
  const finishing = options.subTasks === "complete" ? open : [];
  const withKids = finishing.length === 0 ? "" : ` and ${subTaskCount(finishing.length)}`;
  return {
    summary: `Completed ${described}${withKids}`,
    kids: finishing.length,
    changes: [before, ...finishing].map((row) => ({ table: "tasks" as const, id: row.id, before: row, after: updatedRow(row, taskStatusPatch(row, "completed", undefined, ctx.now), ctx.now) })),
  };
}

export async function snoozeTask(ctx: Ctx, ref: string, until: string): Promise<ChangeResult & { taskId: string }> {
  const tz = await ownerTimezone(ctx);
  const { task: before, described } = await findTask(ctx, ref);
  if (before.done_at !== null) {
    throw new UserError(`${capitalize(taskName(before))} is ${TASK_STATUS_LABELS[taskStatusOf(before)]}, so there is nothing to snooze.`);
  }
  const wake = parseWhen(until, tz);
  if (wake.getTime() <= ctx.now.getTime()) {
    throw new UserError(
      `A task can only be snoozed to a time in the future; ${formatLocal(wake, tz)} has already passed. Give a later time.`,
    );
  }
  const snoozedUntil = wake.toISOString();
  if (before.snoozed_until === snoozedUntil) {
    throw new UserError(`${capitalize(taskName(before))} is already snoozed until ${formatLocal(wake, tz)}. Nothing to change.`);
  }
  const after = updatedRow(before, { snoozed_until: snoozedUntil }, ctx.now);
  const result = await commitChange(ctx, {
    target: { table: "tasks", id: before.id },
    summary: `Snoozed ${described} until ${formatLocal(wake, tz)}`,
    changes: [{ table: "tasks", id: before.id, before, after }],
  });
  return { ...result, taskId: before.id };
}
