# 0066: Undoing a chain of changes to one record, newest first

2026-11-30. The owner's answer to run 14's finding ("Yes, fix undo"). Partly replaces 0009 (what "changed since" means)
and closes the last consequence of 0065.

## Context

0009 says the owner undoes the later changes first, newest first, and the refusal says the same. It did not work: an
undo writes a row back with a new `version` and `updated_at`, and the check "exactly as the change left it" compared
those two columns too. So once any change to a record was undone, no earlier change to it ever could be.

## Decision

1. **A later change that was itself undone does not count.** A row that differs from what the change left only in
   `version` and `updated_at` is walked back through the log: it must be exactly what an undo wrote, then exactly what
   stood before the change that undo reversed, and so on, down to exactly the row this change left. [Small.]
2. **Anything else is refused as before,** with the same message and nothing written: an edit that still stands on any
   row of the change, and a value changed and put back by hand (the versions in between do not lead anywhere). The other
   checks (records that depend on it, choices in use, 0022's invariant) are unchanged and still run. [None.]
3. **The walk reads at most the newest 100 undos** of the rows in question; a change further back is refused. Nothing is
   read for an undo whose rows are exactly as the change left them, so an ordinary undo costs what it did. [Small.]

## Why

- Comparing only the values would be simpler, and wrong: it would undo below an edit that stands when the values happen
  to match (a move away and back by hand).
- The log already holds every step, so no new column and no migration.

## Consequences

- A whole flow (lead, call, Qualify, move, Won) can be taken back, newest first, to no records.
- Still refused, as before: a rule edit below a pause that was undone (the rule keeps the cut-over the resume set), and a
  chain that crosses a migration that added a column the log does not have.
- An undo of a change in parts reads those parts, so a very long chain of big imports of the same records, all undone,
  makes more D1 calls; two in a row stay within 40 (a test counts).
- No new words, no migration, no new dependency. Two older tests pinned the bug (`time-entries.test.ts` and
  `tests/e2e/d1-bulk.test.ts`) and now state the rule: refused while the later change stands, undone after it.
