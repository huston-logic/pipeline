# Run 13: UX audit, then the cleanup list

Brief (2026-11-30): audit the board with no code changes, then fix the cleanup list (C1 to C5) and the audit's
S-sized findings that need no decision. No change to copy wording, navigation or the data model beyond C5; those go
under Needs Grant with options. The audit: docs/audits/2026-11-30-ux-audit.md (findings F1 to F24).

## PRs

- **PR A, `docs/run13-ux-audit`:** the audit document, its 19 screenshots, this plan, one STATUS line. Docs only.
- **PR B, `fix/run13-cleanup`:** tasks B1 to B6 below, one commit each, then the closing docs. Branched from `main`
  after PR A merges (both touch docs/STATUS.md).

## The cleanup list against main (checked 2026-11-30)

| Item | State on main | Run 13 |
|---|---|---|
| C1 delete a deal | Conflicts: SPEC.md rule 4 and AGENTS.md say "No delete tools: archive instead". Deals have an `archived` column, set only by `return_to_lead`; no decision lets the owner archive a deal. | Not built. Options under Needs Grant. |
| C2 the notice closes | Only the "Time logged" note has Close. A change notice stays until the next page. | Build: Close on every notice (B1). |
| C3 "tied to" on Today | The cell shows a name and never the kind; the row has no person status. | Build (B2). |
| C4 column headers | All 21 tables have `<thead>` and `<th scope="col">`. Task lists are not tables and have no header line. | Tables: nothing to do. Task lists get a header line with C3 (B2). |
| C5 task notes | Run 12 added `tasks.description` (migration 0026), edited on the board and taken by `add_task`. | Covered. Skipped. |

## Tasks (PR B)

Each task: an implementer (Sonnet) with only the files it needs, tests first where there is logic, `npm run
check:fast` on commit, one code review (Sonnet) before the next task. One accessibility review over the whole diff
and a local `npm run test:a11y` before the push, because every task touches board markup or `public/board.css`.

### B1. The corner: Close on every notice, one row on a phone (C2, F1, F2 a)

- `src/board/corner.ts`, `corner-state.ts`, `corner-actions.ts`: a change notice gets a Close button. With scripts
  off it is a plain form or link that shows the same page without the notice; with scripts on it empties the notice
  in place. Reuse the `pipeline_corner` cookie and `/corner/close` where they fit.
- `public/board.css`: under 40rem the timer chip stays on one row (time, who, Stop, Undo).
- `public/live.js` is at 3,017 of 3,072 bytes: any new script goes in `public/clock.js`.
- Not changed: the notice's words (F2 b) and who wins after a timer stops (F3). Both need Grant.
- Tests: the notice has Close; closing hides it and nothing else; the Time logged note behaves as before.

### B2. Task rows and Today (C3, C4, F5, F9, F10, F12)

- C3: the "belongs" cell says the kind first (Project, Deal, Lead or Contact), then the name. A person is a Lead when
  their person status is Lead, else a Contact. The row read gains the person status (`src/services/read.ts`,
  through the existing readers; no new D1 call: Today is held to 20).
- C4: from 40rem a task list has one quiet header line (Task, Due, Tied to), hidden from screen readers because
  each cell already carries its own hidden words.
- F10: in a narrow column (a container under about 36rem) the row uses the phone layout.
- F9: an open Add a sub-task, Snooze or Edit takes the row's full width.
- F12: Today's head: gaps from the spacing scale, the stage counts on one tidy line, the Add row aligned.
- F5: the quick add and Add task Title boxes are `required`; the refused page's form gets a normal layout.
- Tests: the kind for each case; a standalone task has an empty cell; Today's D1 count is unchanged.

### B3. Error pages keep the frame (F11)

- The 404 page and refused-form (422) pages are drawn with the same frame as other pages: business name, monogram
  and the tabs that are on for this copy. If this needs more than a few lines in `src/index.ts` or the router, stop
  and queue it as M.

### B4. Tables and filters (F7 a, F13, F18)

- Dates in table cells never wrap; one row height for list tables; the Leads filter line on one row at 1440.
- A soft right edge on a table region while there is more to scroll (CSS only, no script).
- F18 only if it is markup: `data-autosubmit` on the People and Projects selects, the button kept for scripts off.

### B5. Boxes, two unfinished pages, tap targets, gaps (F14 to F17)

- Fieldsets styled as cards (Start from a template, Where AI changes are approved, People found).
- "Edit or add notes" in the record form's card. "Choose project facts": padded cells, accent checkboxes, the
  repeated "Show" and "Position" kept for screen readers only, the three buttons on one row.
- 44px tap targets: "Move to another stage", the Edit links, Cancel, the sort header.
- The gaps listed in F17.

### B6. Closing docs

- Decision 0063 (run 13's rulings) and its index line. docs/STYLE-GUIDE.md sections 7.24 and 7.25. AGENTS.md if a
  rule changed. docs/STATUS.md: current state, Needs Grant (C1's options and the audit's decisions), For the
  master, the timing table; run 12's section moves to docs/history/STATUS-history.md.
- Before and after screenshots at 1440 and 390 in `.owner-review/run13/` and the changed ones in the PR.

## Stops (queued, not built)

- C1 and every audit finding marked "Decision: yes" (F2 b, F3, F7 b, F8, F10's note, F19 to F23).
- Every M or L finding (F4, F6, F19 to F21, F24).
- Any owner-only path. None is expected.

## Judgment calls so far

- The brief did not say "autonomous run" in those words. It did say the audit PR should open "so Grant can read it
  while the rest runs", so the run does not wait for plan approval. Everything else in CLAUDE.md holds.
- Brainstorming was skipped: the brief is the spec and nobody is at the keyboard to answer questions.
- The audit's screenshots (19 files, 3.2 MB, fake seed data only) are committed so the PR can be read on GitHub.
- C1 is read strictly: "delete" conflicts with the no-delete rule, and letting the owner archive a deal is a new
  product rule, so neither is built.
- C2 is built as a Close button, not a timer: an Undo that vanishes on its own is easy to miss, and the style
  guide (7.25, 13) says nothing disappears by itself.
