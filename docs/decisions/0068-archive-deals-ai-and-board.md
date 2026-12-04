# 0068: Archive and bring back deals, from the AI app and on the board

Decided 2026-12-04 (run 15, autonomous; cleanup item C7 in the "09 Feature Requests" doc). Partly replaces 0064:
points 3 ("board only") and 5 ("no Bring back") no longer hold. Builds on 0044 (proposals) and 0067 (proposal-only
actions).

## Context

Decision 0064 put Archive deal on the deal page only, with Undo as the one way back. The owner asked for the AI app to
archive and bring back deals through `propose_changes`, with Undo, for archived deals to stay out of every list and
summary, and for a way to see archived deals and bring one back on the board. The server instructions told the AI
that the only way to retire a deal was to close it.

## Decision

1. **Two proposal-only actions,** `archive_deal` and `unarchive_deal` (`PROPOSAL_ONLY_ACTIONS`, like `update_task`):
   no tool of their own, never small, so the owner always approves them, in chat or on the board. Each is one change
   with Undo. `archive_deal` is the same `archiveDeal` the board uses (its open tasks move to the person).
2. **Bringing a deal back** (`unarchiveDeal`, audit tool `unarchive_deal`) keeps its stage and status. Tasks that
   moved to the person stay there. An open deal whose person is an unqualified lead again makes them Qualified in the
   same change, as reopening a deal does. Refused: a deal that isn't archived, a deal whose person is archived, and an
   open deal whose stage was archived in the meantime (it would drop off the Board). `unarchive_deal` takes the deal's
   id: name matching never picks an archived deal.
3. **Archived deals stay out of every read:** the Board and the lists, Today, `pipeline_summary`, `list_deals`,
   `whats_due`, views and counts already left them out; tests now hold it. `get_deal` still opens one and says it is
   archived.
4. **The board.** An "Archived deals" page (`/pipeline/archived`, linked from Deals) lists them newest first (by last
   change; there is no archived-at column), at most 200, with Bring back on each row, posted in place. An archived
   deal's own page has "Bring back deal" under "This deal is archived." (`POST /deals/<id>/unarchive`).
5. **The instructions** say: close a deal with `update_deal` (lost or not now) or archive it with `archive_deal`
   inside `propose_changes`; `unarchive_deal` brings it back; nothing is ever deleted.

## Why

The same service on both doors keeps one rule for what archiving does. Proposal-only keeps the owner's yes on every
AI change of this kind. A list of archived deals makes Undo-after-30-days unnecessary for bringing one back.

## Consequences

- New words for the owner to review (not approved): "Archived deals", "Bring back deal", "Bring back", "Back to
  deals", "Deals you archived, newest first.", "Deals you archive show up here, and you can bring them back.", "No
  archived deals.", "The deal wasn't brought back", "Brought back deal <title>", "<deal> isn't archived. Nothing to
  do.", the refusals for an archived person or stage, the list lines "archive this deal" and "bring this deal back",
  the `get_deal` headline "is archived (it was in <stage>)", and the reworded instructions line.
- A deal edited while archived moves to the top of Archived deals.
- No open task is ever on an archived deal: archiving moves them to the person; reopening a done task on an archived
  deal, adding a task to one, and undoing a Bring back after the deal got new open tasks are each refused.
- Bringing a deal back keeps the time it entered its stage, so a stage follow-up rule that came due while it was
  archived fires on the next hourly run, with a past due date. (small: count Bring back as a new stage entry)
- One list can't hold `return_to_lead` and then `unarchive_deal` for the same person (a lead can't have an open deal
  while the list is checked); sent as two lists, the person ends up Qualified with the deal back. Safe, and rare.
- New refusals: "<Person> is archived, so "<deal>" can't be brought back. Bring them back first."; ""<deal>"'s stage
  <stage> is archived. Bring the stage back first, then bring the deal back."; "<Task> is on an archived deal. Bring
  the deal back first."; "<Deal> is archived, so it can't take a new task. Bring the deal back first."; and the undo
  refusal "deal <title> has open tasks now. Archive it with archive_deal (or on its page) instead, which moves them to
  the person." Completing or snoozing a closed task now names its status ("is Archived", "is Completed") instead of
  "is already done".
