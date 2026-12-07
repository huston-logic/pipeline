# Run 16: "On the board only" gates configuration too

Brief (2026-12-07, autonomous). Finish what run 11 (decision 0061) started: with approveIn `board`, the AI's
configuration tools still write at once. Gate the rulebook first (its own PR), then the rest. State checked with `gh`
first: main at #107, open PRs Dependabot only (#103, #104). Nothing in STATUS says any of this is built. Decision 0071.

## The pattern (all three PRs)

Run 11's rule tools are the model: a gated tool runs through `configWrite` (today's `ruleWrite`, renamed and shared;
`src/mcp/record-write.ts`). In chat it calls the service at once, exactly as today. Under `board` it proposes one
action through `proposeChanges` and answers with `proposeResult` (the list, then "Approve on the board: <origin>/pending").
The owner's Approve on Pending changes runs the same `applyChanges` (actor owner): one change, one Undo on Changes.
Apply plans again, refuses when a row moved (`reads`) or the list would read differently (`text`), so an approved
change writes exactly what was shown and an out-of-date one is refused.

- **Configuration actions** (`CONFIG_ACTIONS` in `src/services/proposal-actions.ts`) are proposal actions, like
  `RULE_ACTIONS`, not record actions: no "@n", never small, refused inside `propose_changes` while approval is in chat
  (as rules are), and **alone in their list**. Why alone: these services read their own tables straight from the
  database (`ctx.db`), not through the plan, so a second action in the same list would plan on rows the first one
  changed (two `add_stage` would both take the last place). A tool call is one action anyway.
- **The memo** (`src/services/memo.ts`): stages, fields, person and project statuses and work types are memo tables,
  and `PlanCollector.record` refuses a planned write to one. A plan of one configuration action may write them
  (`new PlanCollector({ memoWrites: true })`): nothing reads the memo after its only action. The list is rendered from
  the planned rows; labels elsewhere in that list are the ones it changes from (there is no elsewhere: it is alone).
- **The list** shows each change from the rows, never the action text. New item builders go in
  `src/services/proposal-config-text.ts`, called from `shownList`; every column a written row changes shows
  (`proposal-coverage.test.ts` gets a variant per optional input of every new action).
- **Unchanged:** `update_settings` (the AI may only tighten approval; other settings still apply at once: Needs
  Grant), `undo_change` (already refused under board), imports, the hourly run, the board's own forms.

## PR A: the rulebook (`feat/run16-gate-rulebook`)

- **A1. Plumbing and `update_rulebook`.** `CONFIG_ACTIONS = ["update_rulebook"]`, `isConfigAction`,
  `PROPOSAL_ACTIONS` includes them. Move the tool's input to `updateRulebookInput` in `record-inputs.ts`; add its
  schema, `REF_FIELDS` (none) and `runAction` case. `proposals.ts`: `checkRuleActions` becomes `checkGatedActions`:
  rule actions as before; a configuration action needs `board` ("<tool> writes at once while the owner approves in
  chat; it goes in a list only while they approve on the board only.") and a list of its own ("A change to the
  rulebook ... goes in a list of its own. Send it alone."). `ruleWrite` becomes `configWrite`; the rule tools and
  `update_rulebook` use it. Tool descriptions end with one shared sentence (`BOARD_PROPOSES`).
- **A2. The rulebook in the list.** A new document: `Add` / `Rulebook "<name>"` with its whole text (line breaks kept,
  `withBreaks`). A replaced document: `Update` / `Rulebook "<name>"` and, under it, the lines that change, in order:
  `line N, removes: <text>` and `line N, adds: <text>` (`(blank line)` for an empty one), from a line diff
  (`src/services/line-diff.ts`: common start and end trimmed, LCS on the middle; a middle over 250,000 line pairs
  shows the whole old middle removed and the whole new middle added, still exact). The reads guard holds the old
  text at the version shown, so old plus the shown lines is exactly what a yes writes. Shows `name`, `markdown`.
- **A3. Tests.** `src/services/line-diff.test.ts` (empty, same, insert, delete, replace, blank lines, the fallback;
  applying the diff to the old lines gives the new). `src/mcp/approval-config.test.ts`: in chat `update_rulebook`
  writes at once and `propose_changes` refuses it; under board it proposes with the board link and writes nothing; the
  owner's `applyChanges` writes it as one change, the AI's apply is refused, the owner's Undo restores the old text; a
  document changed since is refused; a list with it and another action is refused; a new document shows its text.
  Coverage variants for `update_rulebook` (new and replaced). One e2e case (`tests/e2e/proposals.test.ts`): board
  setting, `update_rulebook` over MCP, Approve on `/pending`, the text changed, Undo on `/changes`.
- **A4. Docs.** Server instructions rule 5 (and the "change the pipeline by talking" line), `propose_changes`'
  description, decision 0071 and its index line, AGENTS.md "Board approval", SPEC.md and ACCEPTANCE.md where 0061's
  wording lives, docs/UPDATING.md "Run 16".

## PR B: the pipeline's shape (`feat/run16-gate-pipeline-config`)

Tools: `add_stage`, `update_stage`, `archive_stage`, `add_person_status`, `update_person_status`, `add_sub_status`,
`update_sub_status`, `add_field`, `update_field`, `add_project_status`, `update_project_status`,
`archive_project_status`, `add_view`, `update_view`, `archive_view`.

- **B1. Memo writes in a one-action plan** (`plan.ts`, `proposals.ts`), with a test that a two-action list still
  can't write a memo table and that the memo never feeds a later action.
- **B2. Stages and project statuses.** Inputs to `record-inputs.ts`; actions; items: `Stage "Demo booked"` (kind, place
  "after Call done"), a rename `label A -> B`, an archive, and an order change as `order: A, B, C -> A, C, B` (which
  covers every shifted `position`). Project statuses the same, with open or closed.
- **B3. Person statuses and sub-statuses.** Same shape: label, sub-status field name, order, archived.
- **B4. Fields.** `Field "Budget" on deals`: type, choices (all of them, in order), rename, archive.
- **B5. Views.** `View "Partners" (people)`: filters, sort, layout and columns in plain words from `view-spec.ts`,
  order, archive.
- **B6. Tests** as A3 for each kind (chat unchanged, board proposes, Approve once, Undo, stale refused), coverage
  variants, docs (instructions, decision 0071's list).

## PR C: time and campaigns (`feat/run16-gate-time-campaigns`), then closing

Tools: `add_work_type`, `update_work_type`, `set_client_rate`, `add_campaign_draft`, `update_campaign_draft`.

- **C1. Work types and client rates.** Items: `Work type "Design"`: rate, billable by default, order, archive;
  `Rate for Pat Example, Design: $95.00/h -> $110.00/h` (a person named from outside by id). Off while time tracking is
  off, as today (the refusal comes before anything is proposed).
- **C2. Campaign drafts.** `Campaign draft "<name>"`: subject, the whole body (line breaks kept), audience in plain
  words (a view, a status, or N people), schedule fields it sets. Off while campaigns are off. Approving the draft on
  Pending changes only saves the draft: sending still needs the campaign's own review and Approve.
- **C3. Tests** as A3; coverage variants.
- **C4. Closing.** docs/STATUS.md (Current state, Changelog, Needs Grant, For the master in plain words, the timing
  table), decisions index, AGENTS.md.

## Order, reviews, stops

PR A first (it steers every later chat). B and C each branch from main after the PR before merges (B1 is shared).
Per task: one Sonnet review (`review-code`); `review-security` on each PR (it touches /mcp). No board markup changes,
so no a11y review. Nothing here needs a secret, an account, a dependency or a real copy.
