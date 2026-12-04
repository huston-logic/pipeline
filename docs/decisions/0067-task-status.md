# 0067: Task status and blocked reason, and full text in proposals

Decided 2026-12-03 (run 15, autonomous; the owner's brief approved the feature, the calls below are the run's).
Builds on 0044 (proposals), 0046 and 0047 (to-dos and Today), 0057 (sub-tasks), 0062 (task descriptions, actions in
place). Business detail lives in the "09 Feature Requests" doc (FR-24, C5, C6), not here.

## Context

A task was open or done. The owner asked for a status on every task (Not started, In progress, Blocked, Archived,
Completed), a reason that shows only while a task is Blocked, and for the AI app to set them and edit a task through
`propose_changes` only. The cleanup list asked for proposals to show a note or description in full (C6) and whether
tasks need a Notes field (C5).

## Decision

1. **Five fixed statuses** (`not_started`, `in_progress`, `blocked`, `archived`, `completed`; labels in
   `src/db/task-status.ts`), not a table the owner shapes. Migration 0030 adds `tasks.status` (default Not started)
   and `tasks.blocked_reason` (1 to 500 characters, one line); done tasks become Completed. [Small to make editable
   later: a table like `project_statuses`.]
2. **`done_at` is when a task was closed.** Completed and Archived set it; the three open statuses clear it. Every read
   that wants open tasks (`done_at IS NULL`: Today, `whats_due`, the rules, counts, name matching, Archive deal, Back to
   leads) leaves Archived and Completed out with no change. Reads that show done work count Completed only (`list_tasks`
   done, sub-task counts, the project's done list and "N of M done", "What it caught"). [Medium: a separate column.]
3. **One writer.** `taskStatusPatch` (`src/services/task-status.ts`) is the only code that sets status, `done_at` and
   the reason together; every task creator and closer uses it, and a test scans for others. Undo of a snapshot from
   before 0030 derives the status from `done_at`.
4. **Transitions.** Any status can follow any other. Reopening keeps the due date and snooze. Completed goes through
   the same path as Done (the sub-task question stays). Archived is refused while the task has open sub-tasks.
   Leaving Blocked clears the reason; a reason with another status is refused. A sub-task may be reopened under a
   Completed parent, as "leave" already allows, but not under an Archived one (the project tree leaves Archived tasks
   out, so the sub-task would vanish there): set the parent to an open status first. [Small each.]
5. **The AI app: `update_task`, a proposal-only action.** It sets status, reason, title, description and due date as
   one change with one Undo, inside `propose_changes`; it has no tool of its own (`PROPOSAL_ONLY_ACTIONS`) and is never
   a small change, so it always waits for the owner's yes, in chat or on the board. `list_tasks` takes `status` (open
   by default, any one status, or done = Completed); task items carry `status`, and `blockedReason` only while Blocked.
6. **Whose text.** The blocked reason is the owner's text: only the board and an owner-approved `update_task` write
   it; no import, intake or rule does. A title or description the AI edits becomes the owner's text once approved,
   as `update_contact` does. Change summaries never quote the reason ("to Blocked, with a reason"). [Small.]
7. **The board.** A Status form (select, Blocked reason, Set status) in each task row's actions, posted in place like
   Done (`POST /tasks/<id>/status`, tool `set_task_status`). The reason field shows only while Blocked is chosen, in CSS
   (`:has()`), with no script; a browser without `:has()` shows it with its hint. The row shows a tag, "In progress" or
   "Blocked", beside the title and outside its two-line clamp; the reason shows in full in the open row ("Blocked
   reason: ..."). Archived tasks leave the project tree and its "N of M done"; Undo or the AI app brings one back.
   "What it caught" counts Completed only as acted on. [Small: an "Archived" section.]
8. **Full text in proposals (C6).** A proposed note (an activity, or a contact's, deal's or project's notes),
   description, time-entry note or blocked reason shows whole, line breaks kept, in the text list, the structured
   items and the Pending changes page. Approving makes AI text the owner's (point 6), so the owner must see all of it.
   In the stored text a value's later lines start with "| " under their own indent, so no line of a value can pose as
   an item or a heading. Titles and labels keep their limits, and the old value being replaced keeps its 300-character
   cut. A list's text, like its actions, is capped at `CHUNK_BYTES` (about 90 KB): a bigger list is refused with "Send
   it as two lists." A list proposed before this change and applied after it is refused as changed; propose it again.
9. **Import.** A tasks file's `status` column is read (a key or a label, any case, "Done" as Completed) through
   `taskStatusPatch`; a blocked reason column is never read (point 6). A file without it keeps the done-date rule. A
   merge into an existing task never changes its status.
10. **C5, a Notes field on tasks: nothing built.** Run 12's Description (0062, migration 0026) is a task's notes: up to
   10,000 characters with line breaks, on the board and through the AI app.

## Why

Keeping `done_at` as the closed time leaves dozens of open-task reads untouched, so nothing archived or completed can
leak into Today, the rules or the counts. One writer and one test keep status and `done_at` from disagreeing. Proposal
only for the AI matches the owner's brief and rule 7. Full text is what makes approving an AI edit meaningful.

## Consequences

- New words for the owner to review (not approved): the five status labels; "Status", "Blocked reason", "Only for
  Blocked.", "Set status", the tags "In progress" and "Blocked", "Blocked reason: <text>", "The status wasn't set",
  "Choose one of the five statuses.", "Keep the reason to 500 characters or fewer.", "<Task> is under an archived
  task. Set that task to Not started or In progress first."; the import's "status isn't one of Not started, In
  progress, Blocked, Archived, Completed (or Done)"; change summaries "Set <task> to <status>", ", with a
  reason", "blocked reason changed", "blocked reason cleared"; the AI app's instruction line on task status.
- Proposal lists can be long: a 10,000-character description now shows whole.
- An Archived task can be found through `list_tasks status archived`; the board has no list of them.
