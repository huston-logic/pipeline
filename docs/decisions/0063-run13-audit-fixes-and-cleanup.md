# 0063: Run 13: the UX audit's small fixes and the cleanup list (Close on every notice, "tied to", no deal delete)

Run 13, 2026-11-30. Builds on 0062 (the status corner, the task row) and 0043 (tables). The audit:
`docs/audits/2026-11-30-ux-audit.md`. Plan: `docs/superpowers/plans/2026-11-30-run13-ux-audit-cleanup.md`.

## Context

The run 13 brief asked for a UX audit and then two kinds of fix: the cleanup list (C1 to C5) and the audit's
S-sized findings that need no decision. It ruled out changes to copy wording, navigation and the data model. It
left open how a notice closes, what "tied to" shows, and what to do when a cleanup item meets an existing rule.

## Decision

1. **A deal is not deleted, and the board gets no "Archive deal" (C1 not built).** SPEC.md rule 4 and AGENTS.md
   say "No delete tools: archive instead". A deal's `archived` flag is set only by `return_to_lead`. Letting the
   owner archive any deal is a new product rule, so it waits for the owner with options (docs/STATUS.md).
   [Small to build once chosen: a board route over a new archive service, a confirm page, Undo.]
2. **Every corner notice has Close; nothing closes itself (C2).** A change notice gets a Close button. With scripts
   off it is a GET form to the same page without `change`; with scripts on `public/clock.js` empties the live region
   in place and drops `change` from the address. A notice the in-place script writes itself gets a Close button
   too. The "Time logged" note keeps its own Close and its two-minute rule. No timer was added: an Undo that
   vanishes by itself is easy to miss, and the style guide (7.25, 13) says nothing disappears on its own.
   [Small: a timer is a few lines in `clock.js`.]
3. **"Tied to" says the kind, then the name (C3).** A task row's belongs cell reads Project, Deal, Lead or Contact
   before the name: the first of the task's project, deal and person, as before. A person is a Lead when their
   person status is Lead, and a Contact for every other status (Client and Partner included). The status rides on
   the row's existing query and is not in any MCP answer. [Small: show the status's own label instead.]
4. **Task lists get a header line; tables already had headers (C4).** A top-level task list starts with one quiet
   line (Task, Due, Tied to) while its rows are in columns, hidden from screen readers because each cell carries
   its own hidden words. On Today only the first group has it, and a project's Done list has none. [Small.]
5. **C5 is covered by run 12.** `tasks.description` (migration 0026) is the task's notes field. No second field.
6. **The notice's words and who owns Undo after a timer stops are unchanged.** Both are audit findings (F2 b, F3)
   that need the owner.

Also decided:

- A task row lays out by the width of its list, not of the window (a container query: 46rem, or 56rem for a list
  with sub-tasks), so a half-width column on a laptop uses the stacked layout instead of cutting titles. [Small.]
- The quick add, Add task and Add a sub-task forms are no longer `novalidate`: the owner types the title fresh, so
  the browser stops an empty one. Edit forms and record forms stay `novalidate` (0018). [Small.]
- 404 pages, refused forms and confirm pages are drawn with the copy's own frame (`settingsFrame`, `frameFor`). On
  the last 404 in `src/index.ts` the sign-in check runs only for a request that could be signed in (dev mode, or an
  Access token present) and never for a missing file, so an outsider cannot make it read the database. [Small.]
- The selects on Leads, Contacts and Projects apply at once (`data-autosubmit`, markup only; `public/live.js` is
  unchanged). The corner says "Showing 9 leads." or, for a list cut short, "Showing the first 200 of 1,500
  contacts.". The button stays for the search box and for scripts off. [Small.]
- The audit's scroll cue for wide tables on a phone (F7 a) is not built. Without a script it needs a gradient,
  which the style guide bans (13); it joins F7 b under Needs Grant. [Small once allowed.]

## Why

- The brief's own rule: where a cleanup item conflicts with a decision, write the options and do not build.
- Close as a plain form keeps the board working with scripts off (0014) and adds no state: no cookie, no row.
- The kind word comes first so it survives the ellipsis on a phone row.

## Consequences

- `public/clock.js` handles the notice's Close and may call `history.replaceState` (never `pushState`);
  `public/live.js` is unchanged in size (55 bytes under its cap).
- Today's D1 call count is unchanged (8 of 20). A signed-in 404 for an unknown path reads the settings row.
- New words on the board, for the owner to review: "Close" on every notice; "Task", "Due", "Tied to"; the kind
  words "Project", "Deal", "Lead", "Contact" in task rows; "Showing N leads." (and contacts, projects).
- Known gap, left as it was: two quick changes of one filter select can land out of order (`live.js` has no
  sequence check and no room for one).
- Ten audit findings wait for the owner; the audit's last table lists each with options.
