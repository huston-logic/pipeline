# Run 15: task status, the cleanup list, the port clash, cloud runs

Brief (2026-12-03, approved, autonomous). State checked with `gh` first: the undo fix (#101) merged on 2026-12-01;
0 open code-scanning alerts; open PRs are Dependabot only (#104 green; #103 edits `codeql.yml`, an owner path, and has
run no checks). Four areas, three PRs. Business detail (09 doc FR-24, C5 to C7) stays in the Google Docs.

## PR A: task status and blocked reason (`feat/run15-task-status`, decision 0067)

Model: `done_at` is when a task was closed. Completed and Archived both set it; Not started, In progress and Blocked
leave it null. So every read that wants open tasks (`done_at IS NULL`: Today, whats_due, the rules, counts, name
matching, Archive deal, Back to leads) leaves Archived and Completed out with no change. `status` says which.

- **A1. Migration 0030 and the one writer.** `tasks.status` TEXT NOT NULL DEFAULT 'not_started', CHECK in the five
  keys (`not_started`, `in_progress`, `blocked`, `archived`, `completed`); `tasks.blocked_reason` TEXT, CHECK null or
  1 to 500 characters. `UPDATE tasks SET status = 'completed' WHERE done_at IS NOT NULL` (no version bump, as 0026).
  `src/db/task-status.ts`: keys, labels (fixed, never renamed), `taskStatusOf(row)` (a row without `status`, such as an
  old audit snapshot, reads from `done_at`). `src/services/task-status.ts`: `taskStatusPatch(before, status, reason,
  now)` is the only way to set `status`, `done_at` and `blocked_reason` together (Completed or Archived set `done_at`
  to now unless already closed; others clear it; leaving Blocked clears the reason). `completeTask` and every task
  creator go through it. An invariant test scans every writer, like `person-status-invariant.test.ts`. Undo of a change
  whose snapshot has no `status` writes the derived one. `FAKE_ROWS` and the migration test get the new columns.
- **A2. `setTaskStatus` service.** `src/services/task-status.ts`: tool name `set_task_status` on the board. Refusals in
  plain English: same status and reason ("Nothing to change"); a reason without Blocked; Archived with open sub-tasks
  ("Archive or finish its N open sub-tasks first"). Completed goes through `completeTask` (the sub-task question
  stays). Reopening (Completed or Archived to an open status) is allowed and keeps the due date and snooze.
- **A3. The AI app: `update_task` as a proposal action only.** Input `{ task, title?, description?, dueAt?, status?,
  blockedReason?, subTasks? }`, one action, one change, one Undo. In `RECORD_ACTIONS`, never small, and in a new
  `PROPOSAL_ONLY_ACTIONS` list that has no tool of its own (the tool-list tests say so). It calls `updateTask` and
  `setTaskStatus` pieces in collect mode as one change. `proposal-text.ts` shows status, reason, title, description
  and due changes; the coverage test gets a variant per optional field. `list_tasks` takes `status`: `open` (default:
  Not started, In progress, Blocked), any one key, or `done` (kept: Completed). Task items in `list_tasks`,
  `whats_due`, `get_deal` and `get_project` carry `status` and, only when Blocked, `blockedReason`. Instructions:
  one line on task status and `update_task` inside propose_changes.
- **A4. The board, in place.** The task row's fetched actions (`/tasks/<id>/actions`) get a Status form: a select of
  the five, a Blocked reason field shown only while Blocked is chosen (CSS `:has()`, no script; with old browsers it
  shows with its hint), Save, posted live like Done and Snooze (`POST /tasks/<id>/status`, route in `edit-actions.ts`).
  The row shows "In progress", or "Blocked" and its reason, beside the title. Done stays one tap and sets Completed.
  The project tree leaves Archived out and counts "N of M done" over tasks that are not archived.
- **A5. Tests and docs.** Unit tests per piece; an e2e propose and apply of `update_task` with Undo; an a11y in-place
  case (status change, reason shown, Undo, scripts off); decision 0067; AGENTS.md lines.

## PR B: the cleanup list (`fix/run15-cleanup`, decision 0068)

- **C6. Full text (moved into PR A, task A5a,** after A3's security review: approving an AI edit makes its text the
  owner's, so the owner must see it whole). `proposal-text.ts` stops cutting note text, task and template-task descriptions, plan lines,
  time-entry notes and the blocked reason (titles and labels keep their limits). The text list, the structured items
  and the Pending changes page show them whole. A test proposes a 600-character note and checks all three. Check that
  the largest list (25 actions, a 100-task plan with long descriptions) still stores and stays within the D1 budget.
- **C7. Archive and bring back deals.** `archive_deal` (the existing `archiveDeal`) and new `unarchive_deal`
  (`unarchiveDeal`: refuses a live deal; an open deal whose person is now an unqualified lead makes them a Contact in
  the same change, as reopening does) are proposal-only actions with item text. Tests prove archived deals are out of
  the Board, the lists, Today, `pipeline_summary`, `list_deals` and `whats_due`. Board: an "Archived deals" page
  (`/pipeline/archived`, in `boardRoutes`, linked from the Deals list) with Bring back on each row, and Bring back on
  an archived deal's page (`POST /deals/<id>/unarchive`, live). Instructions: replace the "To retire a deal, close
  it" line.
- **C5. Notes on tasks.** Run 12's Description (migration 0026: 10,000 characters, line breaks, board and AI) already
  is a task's notes. Nothing built; said in the summary and decision 0068.

## PR C: port, cloud runs, closing (`chore/run15-cloud-runs`, decisions 0069, 0070)

- **Port.** `npm run preview` moves from 4822 to 4831 (free here; the site template uses 4822 and 4823), with the
  Playwright configs, `lighthouserc.cjs`, `scripts/dev.mjs`, tests and docs. package.json on "Needs your eyes".
- **docs/CLOUD-RUNS.md** from the two Claude Code docs pages as they read today: what differs in the cloud (no
  `gh pr`, REST through `gh api`, PR opened by REST, merge asked for with the `automerge` label, the same required
  checks and CodeQL rule gate it), the setup script (npm 10 install, Playwright's Chromium for a11y, whether the
  default allowlist is enough), the first-run checklist. Linked from docs/PROCESS.md.
- **Owner proposals** in the scratchpad, one batch script: (a) `.github/workflows/automerge-on-label.yml`; (b) the hook
  and settings changes so a cloud run can open a PR and add the label through `gh api`, every block rule kept and the
  selftest passing (run against a copy); (c) `gh label create automerge`.
- **Closing.** docs/STATUS.md once (current state, Needs Grant, For the master, timing table), history moved.

## Rules for the run

Per task: tests first, commit, `check:fast` (hook), one Sonnet review. `review-security` on A3 and C7's actions (they
touch /mcp); `review-a11y` on A4 and the archived page. Full `npm run check` before push (hook). Local a11y for board
changes. No new dependency. New words go under Needs Grant, not approved. Stop queue: anything owner-only, secrets,
real copies.
