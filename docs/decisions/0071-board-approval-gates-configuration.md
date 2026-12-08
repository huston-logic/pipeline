# 0071: "On the board only" gates configuration too

Decided 2026-12-07 (run 16, autonomous). Builds on 0060 and 0061 (board approval) and 0044 (proposals). Closes the
owner call left in 0061's Consequences ("the owner may want these gated too"). No migration.

## Context

Run 11 (0061) made "On the board only" strict for record changes and the rule tools. The AI app could still write
configuration at once under that setting: the rulebook, stages, fields, person statuses and sub-statuses, project
statuses, views, work types, client rates and campaign drafts. Each of those lasts and steers later work (the rulebook
steers every later chat), so the owner asked for them to wait on the board too.

## Decision

- Each of these tools runs through `configWrite` (`src/mcp/record-write.ts`, run 11's `ruleWrite` renamed and
  shared with the rule tools). While approval is in chat it writes at once, exactly as before. While the owner
  approves on the board only it proposes one action through `proposeChanges` and answers the list with the board link
  ("Approve on the board: <origin>/pending"). The owner's Approve on Pending changes runs the same `applyChanges` as
  any list: one change, one Undo on Changes.
- They are proposal actions (`CONFIG_ACTIONS` in `src/services/proposal-actions.ts`), not record actions: no "@n",
  never small, and `propose_changes` refuses them while approval is in chat, as it does rule actions.
- **A configuration action is alone in its list.** These services read their own tables straight from the database,
  not through the plan, and several renumber positions across rows. A second action in the same list would plan on
  rows the first one changed (two added stages would both take the last place). A tool call is one action anyway.
- Stages, fields, statuses and work types are held by the request memo, and a plan refuses a write to a memo table. A
  plan of one configuration action may write them: nothing reads the memo after its only action.
- The list shows each change from the rows the plan would write, never from the action text, and every column a
  written row changes shows. A replaced rulebook document shows the lines that change, numbered, in order
  ("line 4, removes: ...", "line 4, adds: ..."; `src/services/line-diff.ts`); the reads guard holds the old text at
  the version shown, so the old text plus those lines is exactly what a yes writes. A new document shows whole.
  A stage or status added, moved or archived shows the order before and after ("order A, B -> A, C, B";
  `src/services/proposal-positioned-text.ts`), because the service renumbers its neighbours; a sub-status's order is
  only within its own status. A field shows its type and each choice; a view its filters, sort, layout and columns.
  Free text the AI chose (a renamed label, a choice, a sub-status field name, a view's search, source or field value)
  is shown whole, in quotes, with quotes inside escaped (`quotedText`), so it can't hide its end or read as a second
  change. The board's own view pages still shorten filter text.
- An approved list applies exactly what was shown: apply plans again and refuses when a row moved since or when the
  list would read differently now (0044's guards, unchanged).

## Why

- A setting called "On the board only" should not leave the most lasting changes outside it.
- Reusing run 11's path keeps one approval page, one audit shape, one apply and one Undo.
- One action per list costs a tap per change on the board, but needs no change to how a dozen services read their
  tables, and can't plan on stale rows.

## Alternatives considered

- Several configuration actions in one list: would need every configuration service to read its own table through
  the plan (`lookup.ts`) and the memo to lay planned rows over its snapshot. A later run can do it if one tap per change
  is too many.
- A full copy of the new rulebook text instead of the changed lines: exact too, but a one-line change to a long
  document would be hard to find.

## Consequences

- Under board, "add three stages" is three lists on Pending changes, three Approves. At most 10 lists wait at once; an
  11th replaces the oldest (0045), as for record changes.
- `update_settings` is not gated: under board the AI may only tighten approval and AI edits (0060), but its other
  settings (timezone, business name, accent colour, turning time tracking, projects, campaigns or the Brief on or off,
  the campaign daily limit, the project facts, the postal address) still apply at once. The owner's call (STATUS).
- `undo_change` by the AI stays refused under board (0060); imports keep their own board step (0039).
- What the board can't draw is named in the list: spaces and tabs at the end of a changed line ("(ends with 2 spaces)"),
  and every character that draws nothing, reorders text or looks like a plain space (zero-width, bidi overrides, tag
  characters, odd spaces; the class `own-list.ts` refuses) as a token such as "[U+200B]". The stored text keeps them;
  chat is unchanged. Line breaks are stored as "\n", so a change of break kind alone is "Nothing to change".
- Built in this order in run 16: the rulebook first (its own PR), then the pipeline's shape (stages, fields, statuses,
  views), then work types, rates and campaign drafts, each PR on its own.
- A work type shows its rate in dollars and whether it is billable by default; a client rate is shown beside the work
  type's own rate (set, changed or cleared). A campaign draft shows who it goes to (a status, a view, or every person
  by name), its subject, button, first-name fallback, suggested send time and whole body; a changed body shows the
  changed lines, like a rulebook document. Under board a draft the AI app writes has no review address until the owner
  approves it, so its answer gives the board link; sending still needs the campaign's own Approve (0053).
- Wording: server rule 5, the gated tools' descriptions, `propose_changes`' description, SPEC.md, ACCEPTANCE.md,
  UPDATING.md. The Pending page's hint is unchanged (still true; it names small changes and rules only).
