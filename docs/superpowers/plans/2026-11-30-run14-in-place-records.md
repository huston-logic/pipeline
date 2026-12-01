# Run 14: in-place actions for leads, deals and projects (audit finding F4)

Brief (2026-11-30): lead, deal and project actions happen with no full page load, the way task and timer actions do
(decision 0062). Target: a new lead to a started project takes at most 2 page loads, down from 9. Every action keeps
its Undo. No copy changes; any new wording goes under Needs Grant. Before it, its own PR: Archive deal (decision
0064). Audit findings still waiting for the owner (F2 b, F3, F7 b, F10's note, F19 to F23) are not touched.

## How the 9 loads become 2

| Step | Before | After | How |
|---|---|---|---|
| Open Add a lead | 1 | 0 | a panel on the page |
| Add the lead | 1 | **1** | lands on the new lead's page (another record) |
| Log a call | 1 | 0 | posts in place |
| Open Qualify | 1 | 0 | a panel |
| Qualify | 1 | **1** | lands on the new deal's page (another record) |
| Move to Call booked | 1 | 0 | posts in place |
| Move to Won: the question | 1 | 0 | the confirm page's form, where the Move form was |
| Mark as Won | 1 | 0 | in place, then Start a project opens as a panel |
| Add the project | 1 | 0 | in place: the deal page lists the project, with its link |

## Contract (what the tasks share)

- **Regions on record pages.** Contact, deal and project pages mark parts as `data-region`, never the whole `main`.
  A region holding a form the owner may be typing in (Log, Add a task line, the approval setting) has `data-keep`: it
  is swapped only when the form that was sent is inside it. (Today `data-keep` applies to filters only; it widens.)
- **Panels.** A link with `data-panel` (and an `id`) is fetched on a plain click and its page's form is shown in a
  `section.inline-panel` after the link's block. From the fetched page come: the `h1`'s content as the panel's `h2`,
  the `.lede`, and the one `[data-panel-body]`. One panel at a time. Cancel, "Back to the page" and Escape close it and
  put focus back. A GET form inside (Show tasks) refills the panel. With scripts off it is an ordinary link.
- **Questions and refusals in place.** A live form answered with a page instead of 204 (nothing was written): when
  that page has a `[data-panel-body]`, the panel takes the form's place (the form comes back on Cancel, so no id is
  on the page twice); else the plain post, as now. Opt-in per page: the sub-task question (F19) is not marked.
- **Stay.** A redirect result may carry `stay` (the page to stay on) and `panel` (a path to open after). Only for
  `X-Live`: headers `X-Stay` and `X-Panel`. The script uses `X-Stay` when it names the page it is on, else
  `X-Location`. With scripts off the 303 is exactly as before.
- **Undo.** The corner's Undo posts in place for every change. On a page with no region but the corner, a change
  outside tasks and timers still loads the page (it may be stale).
- **Order.** Each page read is numbered as it starts; an answer older than one already shown is dropped (the known
  gap in decision 0063).
- **Scripts.** `live.js` keeps posts, swaps and filters. New `public/panel.js` (every signed-in page, after `clock.js`)
  holds panels, plus the row-forms and discard-timer code moved out of `live.js`. Shared through one `window.board`
  object. Each under 3 KB gzipped; same bans (no `innerHTML`, no `pushState`, only fetched text is parsed).

## Tasks

Per task: tests first where there is logic, `check:fast` on commit, one Sonnet review. Opus writes A (the scripts).

- **A. Scripts.** `live.js`, `panel.js`, `layout.ts` (script tag), `scripts/build.test.mjs`. `board.js` listens on the
  document (its Log focus and Copy prompt must survive a swap). The kanban keeps its sideways scroll over a swap.
- **B. Server marks.** `ActionResult.stay`/`panel` and `post.ts` headers; `[data-panel-body]` on `recordFormPage`,
  the Won and Back to leads questions, the undo question, `refusedPage` and `refusedFormPage`; `data-panel` on Add a
  lead, Add a deal, Add contact, Qualify, Edit details, Edit deal, the next step link, Edit project, Start a project.
- **C. Lead and deal pages.** Regions on contact and deal pages; `live` on Log, Log it, lead status, Move to (page and
  card), Back to leads, Archive deal. Won stays and opens the project panel; a project added from a deal or a person
  stays there.
- **D. Project and pending pages.** Regions; `live` on Save status, Archive, Log it, Approve, Discard, the setting.
- **E. Style and browser tests.** `.inline-panel`; new cases in `tests/a11y/in-place.spec.ts` with axe scans: the whole
  flow counted at 2 loads, each Undo, a refused form, Cancel and Escape, scripts off.
- **F. Closing.** Decision 0065, AGENTS.md, STYLE-GUIDE, STATUS, before and after shots at 1440 and 390.

## Reviews

One Sonnet code review per task. `review-security` on A and B (new response headers, fetched markup, the write path).
`review-a11y` over the whole branch. Opus does the final whole-run review.

## Judgment calls

- Adding a project from a deal stays on the deal page with scripts on (it used to open the project). The target needs
  it, and the project's link is on the page. (cost to change: small, drop `stay`)
- Landing on another record (a new lead, a new deal) is still a page load. Swapping whole pages in place would need
  `pushState`, which AGENTS.md rules out. (cost: medium, a decision of its own)
- Edit forms open as panels too: they are lead, deal and project actions, and the mechanism is the same. (small)
- The sub-task question (F19) and the notice's wording (F2 b) are left exactly as they are: the owner's decisions.
