# 0065: Lead, deal and project actions in place (run 14): panels, questions where the form was, staying on the page

Run 14, 2026-11-30. Builds on 0062 (in place means posting the real form and swapping regions) and closes audit finding
F4. Plan: `docs/superpowers/plans/2026-11-30-run14-in-place-records.md`.

## Context

The audit counted 9 full page loads from a new lead to a started project. Task and timer actions were already in place.
The owner's brief: lead, deal and project actions work the same way, at most 2 loads, every action keeps its Undo, and
no copy changes.

## Decision

1. **A panel shows a board page's own form on the page the owner is on.** A link with `data-panel` (Add a lead, Add a
   deal, Add contact, Qualify, Edit, Start a project) is fetched on a plain click; its page's `h1` becomes the panel's
   `h2`, with its lede and its `[data-panel-body]`. One renderer, one write path; with scripts off it is a link. [Medium.]
2. **A question or a refusal takes the form's place.** A live form answered with a page instead of 204 shows that page's
   `[data-panel-body]` where the form was; Cancel or "Back to the page" puts the form back. Won, Lost, Not now, Back to
   leads and an Undo that removes records are marked. The sub-task question is not: it is the owner's decision (F19).
   [Small.]
3. **Record pages mark parts as regions, never the whole page.** Every part an action can change is in a `data-region`,
   drawn even when empty. A region with a form the owner may be typing in has `data-keep`: only its own form swaps it. A
   panel something was typed in is never replaced; opening another puts the focus on it. [Small.]
4. **Staying on the page.** A redirect result may carry `stay` and `panel`, sent as `X-Stay` and `X-Panel` only on the
   204 for `X-Live`. After Won the deal page stays and Start a project opens; a project started from a deal or a person
   stays there and the focus goes to its section, with the project's link. With scripts off the 303 is as before. The
   owner's target needs this; before, the project's page opened. [Small: drop `stay`.]
5. **Another record is still a page load.** The new lead's page and the new deal's page load: that is the two. Swapping
   whole pages would need `pushState`, which AGENTS.md rules out. [Medium: its own decision.]
6. **Every corner Undo posts in place**, except on a page with no region but the corner, where a change outside tasks and
   timers still loads the page (`data-fresh`). [Small.]
7. **Page reads are numbered**, so an older answer never replaces a newer one (the gap left in 0063). [Small.]
8. **Nothing is written twice by the script.** A server error or no answer is never posted again by itself; it says
   "Couldn't save. Check your connection and try again." and keeps the page. [Small.]
9. **Scripts:** `public/panel.js` is new, on every signed-in page after `clock.js`; the row forms moved to it from
   `live.js`, the discard question to `clock.js`. They share `window.board`. Each stays under 3 KB gzipped. [Small.]

## Why

- The server keeps drawing every form and checking every write, so nothing can be done in a panel that a page refuses.
- A question where the form was needs no pop-up and no scroll.

## Consequences

- New lead to started project: 9 loads before, 2 after, measured in Chrome at 1440 and 390 and held by a browser test.
- No new words. An expired sign-in still says "Couldn't save. Check your connection and try again."; saying "you're
  signed out" would be new copy, so it waits for the owner.
- Half-typed values still lost when another action swaps their part: a lead's check-back date, a chosen but unsaved stage
  or project status, and an open task row's fields (as in 0062).
- Undoing two changes to one record, one after the other, is refused ("changed since") although the message says to undo
  the later one first. That is existing service behaviour, found while testing; not changed here.
