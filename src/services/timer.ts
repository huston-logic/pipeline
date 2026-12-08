// start_timer and stop_timer (decision 0049). The running timer is a time entry with no end; at most one runs (the
// one-running index, migration 0018). Stopping fixes its end, minutes and rate in one change that also logs the notes
// as a note on its person or deal and adds a "Next step" task when asked. A timer left running longer than 16 hours
// can't be stopped without its real start or end.
import type { ActivityRow, ContactRow, DealRow, ProjectRow, TaskRow, TimeEntryRow, WorkTypeRow } from "../db/db.ts";
import { newId } from "../ids.ts";
import { formatLocal, localDate, localWhen, parseWhen } from "../time.ts";
import { activityEffects } from "./activities.ts";
import { type ChangeResult, commitChange, type Ctx, isRunningTimerFailure, rowKey, type RowChange, updatedRow } from "./change.ts";
import { rowLabel } from "./describe.ts";
import { UserError } from "./errors.ts";
import { clean, whenOrNull } from "./input.ts";
import { isTrusted } from "./labels.ts";
import { refuseNewTaskOnArchivedDeal } from "./archived-deal-guard.ts";
import { contactById, dealById, nextPosition, ownerTimezone, projectById, type Source, timeEntryById, workTypeById } from "./lookup.ts";
import { requireTimeTracking } from "./settings.ts";
import { taskStatusPatch } from "./task-status.ts";
import {
  ENTRY_MAX_MINUTES,
  entryLine,
  minutesBetween,
  rateFor,
  resolveLinks,
  runningTimer,
  tooLong,
  whoOf,
} from "./time-entries.ts";
import { formatDuration } from "./time-format.ts";
import { findWorkType } from "./work-types.ts";

export { runningTimer };

export interface TimerSubject {
  contact?: string;
  deal?: string;
  task?: string;
  /** Project id or exact name: its person is the timer's person, with no deal. */
  project?: string;
  workType?: string;
}

export interface StopInput {
  /** What was done: kept on the entry, and logged as a note on its person or deal. Owner text. */
  notes?: string;
  /** A work type's name or id; null means none (clearing the one the timer has); left out keeps the timer's own. */
  workType?: string | null;
  billable?: boolean;
  /** Adds the task "Next step" (or "Next step: <deal title>") due then, on the same person or deal. */
  nextStepDate?: string;
  /** The real start, for a timer started late or left running. */
  startedAt?: string;
  /** The real end; the default is now. */
  endedAt?: string;
}

/** "10:00 AM", or "Wed Nov 18, 9:10 AM" when it wasn't today. */
export function sinceText(at: string, now: Date, tz: string): string {
  const full = formatLocal(at, tz);
  return localDate(new Date(at), tz) === localDate(now, tz) ? (full.split(", ").at(-1) ?? full) : full;
}

/** "A timer is already running for <label> since 9:10 AM. Stop it first." for the timer running now, or null. */
export async function runningTimerRefusal(src: Source, now: Date): Promise<string | null> {
  const running = await runningTimer(src);
  return running === null ? null : alreadyRunning(src, running, now, await ownerTimezone(src));
}

async function alreadyRunning(src: Source, running: TimeEntryRow, now: Date, tz: string): Promise<string> {
  const who = await whoOf(src, running);
  return `A timer is already running${who === null ? "" : ` for ${who}`} since ${sinceText(running.started_at, now, tz)}. Stop it first.`;
}

export async function startTimer(ctx: Ctx, subject: TimerSubject): Promise<ChangeResult & { entryId: string }> {
  const { db } = ctx;
  await requireTimeTracking(ctx);
  const tz = await ownerTimezone(ctx);
  const running = await runningTimer(ctx);
  if (running) throw new UserError(await alreadyRunning(ctx, running, ctx.now, tz));
  const links = await resolveLinks(ctx, subject);
  const taskWorkType = subject.workType === undefined && links.task?.work_type_id != null ? await workTypeById(ctx, links.task.work_type_id) : null;
  const workType = subject.workType === undefined ? (taskWorkType?.archived === 0 ? taskWorkType : null) : await findWorkType(ctx, subject.workType);
  const now = ctx.now.toISOString();
  const row: TimeEntryRow = {
    id: newId("te"),
    contact_id: links.contact?.id ?? null,
    deal_id: links.deal?.id ?? null,
    task_id: links.task?.id ?? null,
    project_id: links.project?.id ?? null,
    started_at: now,
    ended_at: null,
    minutes: null,
    work_type_id: workType?.id ?? null,
    billable: workType?.billable_default === 1 ? 1 : 0,
    // Fixed when the timer stops.
    rate: null,
    notes: null,
    activity_id: null,
    archived: 0,
    untrusted_fields: "[]",
    version: 1,
    created_at: now,
    updated_at: now,
  };
  const line = await entryLine(ctx, row);
  try {
    const result = await commitChange(ctx, {
      target: { table: "time_entries", id: row.id },
      summary: `Started a timer at ${sinceText(now, ctx.now, tz)}${line === "" ? "" : `: ${line}`}`,
      changes: [{ table: "time_entries", id: row.id, before: null, after: row }],
    });
    return { ...result, entryId: row.id };
  } catch (error) {
    // Another start won the race: answer as if it had been there first.
    const other = isRunningTimerFailure(error) ? await runningTimer(db) : null;
    if (other) throw new UserError(await alreadyRunning(db, other, ctx.now, tz), { cause: error });
    throw error;
  }
}

/** "Next step: <deal or project name>" when that is the owner's own text, else "Next step". */
function nextStepTitle(deal: DealRow | null, project: ProjectRow | null): string {
  if (project !== null) return isTrusted(project, "name") ? `Next step: ${project.name}` : "Next step";
  return deal !== null && isTrusted(deal, "title") ? `Next step: ${deal.title}` : "Next step";
}

/** "Fri Nov 20", or "Fri Nov 20, 9:00 AM" when a time was given. */
function dueText(at: string, tz: string): string {
  const full = formatLocal(at, tz);
  return localWhen(at, tz).includes("T") ? full : (full.split(",")[0] ?? full);
}

/**
 * What logging time adds beside the entry: a note on its person or project when there are notes, and the "Next step" task
 * when asked. Shared by stopping a timer and adding to time already logged.
 */
async function timeLogEffects(
  ctx: Ctx,
  tz: string,
  subject: { deal: DealRow | null; contact: ContactRow | null; project: ProjectRow | null },
  input: { notes: string | null; nextStepDate?: string },
): Promise<{ changes: RowChange[]; parts: string[]; activityId: string | null; taskId: string | null }> {
  const { deal, contact, project } = subject;
  const { notes } = input;
  const stamp = ctx.now.toISOString();
  const changes: RowChange[] = [];
  const parts: string[] = [];

  let activityId: string | null = null;
  if (notes !== null && (contact !== null || project !== null)) {
    // Logged now, as log_activity logs a note: the moment the owner wrote it.
    const activity: ActivityRow = {
      id: newId("ac"),
      deal_id: deal?.id ?? null,
      contact_id: contact?.id ?? null,
      project_id: project?.id ?? null,
      type: "note",
      summary: notes,
      untrusted_text: null,
      data: null,
      occurred_at: stamp,
      actor: ctx.actor,
      version: 1,
      created_at: stamp,
    };
    const effects = await activityEffects(ctx, activity, deal, contact, ctx.now);
    changes.push({ table: "activities", id: activity.id, before: null, after: activity }, ...effects.changes);
    activityId = activity.id;
    parts.push("logged a note");
  }

  let taskId: string | null = null;
  if (input.nextStepDate !== undefined) {
    refuseNewTaskOnArchivedDeal(deal, contact);
    const task: TaskRow = {
      id: newId("tk"),
      deal_id: deal?.id ?? null,
      contact_id: contact?.id ?? null,
      project_id: project?.id ?? null,
      parent_id: null,
      position: project ? await nextPosition(ctx, project.id, null) : null,
      title: nextStepTitle(deal, project),
      due_at: whenOrNull(input.nextStepDate, tz),
      ...taskStatusPatch(null, "not_started", undefined, ctx.now),
      snoozed_until: null,
      source: "owner",
      untrusted_fields: "[]",
      version: 1,
      created_at: stamp,
      updated_at: stamp,
    };
    changes.push({ table: "tasks", id: task.id, before: null, after: task });
    taskId = task.id;
    parts.push(`added ${rowLabel("tasks", task)}${task.due_at === null ? "" : ` due ${dueText(task.due_at, tz)}`}`);
  }
  return { changes, parts, activityId, taskId };
}

export async function stopTimer(
  ctx: Ctx,
  input: StopInput,
): Promise<ChangeResult & { entryId: string; activityId: string | null; taskId: string | null }> {
  await requireTimeTracking(ctx);
  const tz = await ownerTimezone(ctx);
  const running = await runningTimer(ctx);
  if (!running) throw new UserError("No timer is running. Start one with start_timer, or add the time with add_time_entry.");
  if (ctx.plan?.reads()[rowKey("time_entries", running.id)] === null) {
    throw new UserError("A timer started in this list can't be stopped in the same list. Use add_time_entry with the start and end instead.");
  }

  const start = input.startedAt === undefined ? new Date(running.started_at) : parseWhen(input.startedAt, tz);
  const end = input.endedAt === undefined ? ctx.now : parseWhen(input.endedAt, tz);
  if (end.getTime() < start.getTime()) throw new UserError("The end must be after the start. Edit the start or end.");
  if (end.getTime() > ctx.now.getTime()) throw new UserError("A time entry can't end in the future. Give an end that has passed.");
  const minutes = minutesBetween(start, end);
  if (minutes > ENTRY_MAX_MINUTES) {
    if (input.startedAt !== undefined || input.endedAt !== undefined) throw new UserError(tooLong(minutes));
    throw new UserError(
      `The timer has been running since ${formatLocal(start, tz)} (${formatDuration(minutes)}), and an entry can be at most ` +
        "16 hours. Edit the start or end: stop it with startedAt or endedAt.",
    );
  }

  const deal = running.deal_id === null ? null : await dealById(ctx, running.deal_id);
  const contact = running.contact_id === null ? null : await contactById(ctx, running.contact_id);
  const project = running.project_id == null ? null : await projectById(ctx, running.project_id);
  const workType =
    input.workType === null
      ? null
      : input.workType !== undefined
        ? await findWorkType(ctx, input.workType)
        : running.work_type_id === null
          ? null
          : await workTypeById(ctx, running.work_type_id);
  const billable = input.billable ?? (input.workType !== undefined ? workType?.billable_default === 1 : running.billable === 1);
  const notes = clean(input.notes ?? null);
  const { changes, parts, activityId, taskId } = await timeLogEffects(ctx, tz, { deal, contact, project }, { notes, nextStepDate: input.nextStepDate });

  // Last, so the note it points at is written first and an undo clears the link before removing the note.
  const after = updatedRow(
    running,
    {
      started_at: start.toISOString(),
      ended_at: end.toISOString(),
      minutes,
      work_type_id: workType?.id ?? null,
      billable: billable ? 1 : 0,
      rate: billable ? await rateFor(ctx, workType?.id ?? null, contact?.id ?? null) : null,
      notes: notes ?? running.notes,
      activity_id: activityId ?? running.activity_id,
    },
    ctx.now,
  );
  changes.push({ table: "time_entries", id: running.id, before: running, after });
  const result = await commitChange(ctx, {
    target: { table: "time_entries", id: running.id },
    summary: [`Stopped the timer: ${await entryLine(ctx, after)}`, ...parts].join("; "),
    changes,
  });
  return { ...result, entryId: running.id, activityId, taskId };
}

/** Discards the running timer as if it never started: the entry is archived with no end, so nothing counts it and an undo restores it. */
export async function cancelTimer(ctx: Ctx): Promise<ChangeResult & { entryId: string }> {
  await requireTimeTracking(ctx);
  const tz = await ownerTimezone(ctx);
  const running = await runningTimer(ctx);
  if (!running) throw new UserError("No timer is running.");
  const line = await entryLine(ctx, running);
  const after = updatedRow(running, { archived: 1 }, ctx.now);
  const result = await commitChange(ctx, {
    target: { table: "time_entries", id: running.id },
    summary: `Discarded the timer started at ${sinceText(running.started_at, ctx.now, tz)}${line === "" ? "" : `: ${line}`}`,
    changes: [{ table: "time_entries", id: running.id, before: running, after }],
  });
  return { ...result, entryId: running.id };
}

/**
 * Adds to time already logged (the board's "Edit or add notes", tool log_time): notes replace the entry's and are logged as
 * a note as a stop does, a work type or billable change reprices as an edit does, nextStepDate adds the task, and a
 * start or end changes the span (1 to 960 minutes). Only what is given changes.
 */
export async function amendTime(ctx: Ctx, entryId: string, input: StopInput): Promise<ChangeResult & { taskId: string | null }> {
  await requireTimeTracking(ctx);
  const tz = await ownerTimezone(ctx);
  const before = await timeEntryById(ctx, entryId);
  if (!before) throw new UserError(`No time entry "${entryId}".`);
  if (before.ended_at === null) throw new UserError("That entry is still running. Stop it first.");
  if (before.archived === 1) throw new UserError("That entry is archived. Restore it first.");
  if (Object.values(input).every((value) => value === undefined)) throw new UserError("Nothing to change: give notes, a work type, a next step date or new times.");

  const set: Partial<TimeEntryRow> = {};
  if (input.startedAt !== undefined || input.endedAt !== undefined) {
    const start = input.startedAt === undefined ? new Date(before.started_at) : parseWhen(input.startedAt, tz);
    const end = input.endedAt === undefined ? new Date(before.ended_at) : parseWhen(input.endedAt, tz);
    if (end.getTime() <= start.getTime()) throw new UserError("The end must be after the start. Edit the start or end.");
    if (end.getTime() > ctx.now.getTime()) throw new UserError("A time entry can't end in the future. Give an end that has passed.");
    const minutes = minutesBetween(start, end);
    if (minutes > ENTRY_MAX_MINUTES) throw new UserError(tooLong(minutes));
    Object.assign(set, { started_at: start.toISOString(), ended_at: end.toISOString(), minutes });
  }

  const deal = before.deal_id === null ? null : await dealById(ctx, before.deal_id);
  const contact = before.contact_id === null ? null : await contactById(ctx, before.contact_id);
  const project = before.project_id == null ? null : await projectById(ctx, before.project_id);
  let workTypeId = before.work_type_id;
  let workType: WorkTypeRow | null = null;
  if (input.workType !== undefined) {
    workType = input.workType === null ? null : await findWorkType(ctx, input.workType);
    workTypeId = workType?.id ?? null;
    set.work_type_id = workTypeId;
  }
  const billable = input.billable ?? (input.workType !== undefined ? workType?.billable_default === 1 : before.billable === 1);
  set.billable = billable ? 1 : 0;
  if (!billable) set.rate = null;
  else if (input.workType !== undefined || input.billable !== undefined) set.rate = await rateFor(ctx, workTypeId, contact?.id ?? null);

  const notes = clean(input.notes ?? null);
  const { changes, parts, activityId, taskId } = await timeLogEffects(ctx, tz, { deal, contact, project }, { notes, nextStepDate: input.nextStepDate });
  if (notes !== null) set.notes = notes;
  if (activityId !== null) set.activity_id = activityId;

  // Last, so the note it points at is written first and an undo clears the link before removing the note.
  const after = updatedRow(before, set, ctx.now);
  changes.push({ table: "time_entries", id: before.id, before, after });
  const result = await commitChange(ctx, {
    target: { table: "time_entries", id: before.id },
    summary: [`Updated time: ${await entryLine(ctx, after)}`, ...parts].join("; "),
    changes,
  });
  return { ...result, taskId };
}
