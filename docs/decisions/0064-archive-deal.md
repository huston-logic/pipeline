# 0064: Archive deal, and the owner's answers to run 13

Answered 2026-11-30. Partly replaced by 0068 (2026-12-04): points 3 and 5 no longer hold. Partly replaces 0063 (point 1, the C1 answer). It also answers the audit's F8 and drops its F7 (a) scroll cue
(`docs/audits/2026-11-30-ux-audit.md`). Builds on 0063 and on "No delete tools: archive instead" (SPEC.md rule 4,
AGENTS.md).

## Context

Run 13 did not build cleanup item C1 (delete a deal). Decision 0063, point 1, kept the rule "No delete tools: archive
instead" and left the choice to the owner, with options. The owner answered on 2026-11-30. The same answer covers the
audit decisions that the owner chose to answer.

## Decision

1. **The deal page has "Archive deal".** It is one tap, with Undo in the corner. There is no delete. Any live deal can
   be archived, whatever its stage. Its stage and status stay. [Small.]
2. **Its open tasks move to the person in the same change,** as Back to leads does, so none disappear. Done tasks stay
   on the deal. The person's status does not change, and a linked project does not change. [Small.]
3. **Board only.** The service is `archiveDeal` (`src/services/archive-deal.ts`), the audit tool name is
   `archive_deal`, and the route is `POST /deals/<id>/archive`. There is no MCP tool, as with `move_task`. [Small: a
   tool over the same service, plus its proposal text.]
4. **No confirm page,** like the project's Archive. [Small.]
5. **No "Bring back" button.** Undo (in the corner, or on Changes for 30 days) brings the deal back while nothing else
   has changed it. [Small.]
6. **Deals keeps opening on the Board.** The audit's F8 is closed; the Board stays the first view. [No change.]
7. **The scroll cue for wide tables on a phone (F7 a) is dropped.** Rows or tables on a phone (F7 b) stay open.
8. **The other nine audit decisions are not answered.** Run 13's new words stay as built and are not approved yet.

## Why

Archiving fits the rule that nothing is deleted. Every read already leaves archived deals out, so the change needs no
new read path. One tap plus Undo is the least friction for the owner, and it keeps the audit trail.

## Consequences

- An archived deal leaves the Board, the lists, the counts, Today and the rules. Its page still opens by its address
  and says "This deal is archived."
- Archiving a Won, Lost or Not now deal takes it out of those counts too. A project started from it keeps its link, and
  a timer running on it still stops.
- Undoing the archive of an open deal is refused when the person has become a lead since. The refusal points to
  `update_deal`, which reopens the deal and makes them a contact again.
- New words for the owner to review (not approved yet): "Archive deal"; "Archived deal <title>"; "; moved N open
  task(s) to <person>"; "The deal wasn't archived".
- Still open for the owner: the nine audit decisions listed in docs/STATUS.md, "Needs Grant" 6g.
