# Status

History of every earlier run: [docs/history/STATUS-history.md](history/STATUS-history.md).

## Current state

Checked on 2026-11-30 against the repo files and `gh` (PR states, open code-scanning alerts) and package.json.

- **Merged:** everything in the spec and in the runs 2, 4, 5 and 6 briefs, all of run 7 (#73, #74, #75), all of run 8 (#76, #77, #78, #79), run 9's core and board pages (#82, #83), run 10 (#87 to #91), run 11 (#92), run 12 (#93 to #96) and run 13's audit (#97). The repo has migrations 0001 to 0029 and decisions 0001 to 0063.
- **Open:** run 13 PR B, the fixes (this PR). No other pull request is open.
- **Board, run 13 (decision 0063):** a UX audit (docs/audits/2026-11-30-ux-audit.md, 24 findings) and its small fixes: every notice has Close and the timer chip is one row; task rows say what they are tied to (Project, Deal, Lead, Contact) under a header line; rows fit narrow columns and their forms use the full row; an empty to-do title is stopped; error and confirm pages keep the copy's tabs; list tables have one row height and unwrapped dates; filters on Leads, Contacts and Projects apply at once; 44px tap targets; the timer notes and project facts pages match the rest.
- **Board, run 12 (decision 0062):** task descriptions and editing; one-tap actions in place (Done, Snooze, add, save, move, Start timer, Stop, Undo) with a status corner for the timer and the latest change; one task row everywhere; Today grouped (13 rows on a laptop, 7 on a phone with the demo seed); the project page in one column with the facts you choose; tabs Today, Deals, People, Projects, Marketing, More; Companies is Accounts and Company is Account; tables by default; the Brief is a switch, off by default.
- **Projects (runs 9 and 10):** delivery after the sale, off by default: a project from a won deal or by hand (or internal, with no client), tasks with sub-tasks, notes and time, the owner's own statuses, fields and saved views, task plans from the AI app, templates, the Projects list and project page (0055 to 0059).
- **Board approval (run 10, strict in run 11):** the owner can choose to approve AI changes on the board only, on the Pending changes page; In chat is the default (0060). Run 11 made it strict: nothing the AI app does applies at once, small changes and rule changes included (0061).
- **Managed hosting (decision 0054):** every client copy is hosted in Grant's own Cloudflare account on Workers Paid, behind one Zero Trust organisation (the owner signs in as an allowed email). Email goes from the client's own domain through Grant's one Resend account. On request a copy moves to the client's own accounts (docs/OFFBOARDING.md, **not yet rehearsed**). Docs only: no code, test or check changed.
- **Campaigns (run 8):** email campaigns, off by default: drafts by the AI app or by hand, review and approve on the board, batches every 15 minutes within a daily limit, one-click unsubscribe, delivery results by webhook (0053).
- **Built earlier:** board editing and the daily screen (0014 to 0021, 0047, 0050, 0051); pipeline and contacts (0016, 0017, 0020, 0043); people and leads (0022 to 0029, 0040 to 0043); CSV import (0034 to 0039); AI app approval, to-dos and capture (0044 to 0048); time tracking, off by default (0049 to 0051); the brief's phone notification (0030) and email logging (0031).
- **Brief and alerts:** the daily brief is off until the owner turns it on (0062), with its rules (0010, 0011); "What it caught" report (0032); `/intake` website form (0012).
- **Build process (run 7):** `npm run check:fast` (commit check, decision 0052), one shared Worker for the e2e tests, `npm run check:process`, docs/PROCESS.md for the build rules, a one-line-per-decision index in docs/decisions/README.md.
- **Sign-in, copies and protection:** Cloudflare Access for the board and `/api`, OAuth for `/mcp` (0006); the owner updates copies with `npm run copies:update` (0007); copies live in the owner's account (0054). The "Protect main" ruleset is active (details in CLAUDE.md). 0 open code-scanning alerts on 2026-11-30 (`gh`). Merging deploys nothing (decision 0007).
- **Dependencies** (exact-pinned): runtime `agents` 0.33.0, `@modelcontextprotocol/server` 2.4.0, `@cloudflare/workers-oauth-provider` 1.2.4, `postal-mime` 4.2.1, `zod` 4.6.7. Dev: `@playwright/test` 1.65.1, `@modelcontextprotocol/client` 2.4.0, `typescript-eslint` 8.73.0 (Dependabot updates). Runs 5 to 13 added none.
- **Tests:** npm run check passes (2348 unit, 80 e2e); local a11y 459 passed. CI runs a11y and Lighthouse too.
- **First copy:** your copy "grant" was updated to run 6 on 2026-11-24 (you confirmed). Runs 7 to 12 (migrations 0019 to 0029) reach it when you run the update (Needs Grant 3). Its live state, and which Cloudflare account holds it, cannot be checked from the repo or `gh`.

## Needs Grant

Steps only you can do, in order. Items marked "per copy" repeat for each new client copy.

1. **Create the `full-audit` label.** Use Issues > Labels > New label, or `gh label create full-audit --description "Run the full a11y and Lighthouse audits on this PR"`. Adding it to a PR forces both audits. Adding any label re-runs a PR's CI.
2. **The site template's own docs/PROCESS.md.** Make it in the same format, as its own run in huston-logic/site-template. It is a different product, so it is not a straight port.
3. **Update your copies to run 13 (per copy).** Run `npm run copies:update -- --copy <name> --dry-run` first, then the same command without `--dry-run`. Migrations 0019 to 0029 apply. Runs 12 and 13 add no cron and no secret, and run 13 adds no migration. After the update the Brief is OFF on every copy until you ask your AI app to turn it on ("Turn the Brief on."). Then follow docs/UPDATING.md, "Run 8", "Run 9", "Run 10: after you update" and "Run 12". A copy still on run 4 or 5 needs "Run 4" and "Run 5" first. Projects stay off until you turn them on, and approval stays In chat until you choose.
4. **Copy wording to review from run 6.** Nothing was changed without you: the tasks import lede and SPEC.md's tasks line (#64); Today's labels "Add a to-do", "Due date / Newest first / Person", "Nothing to do." (#65); the timer bar and the What did you do? page (#68); the time pages, "Billable" choices and CSV labels such as "No person" (#69); the "capture" rulebook document's text (migration 0017), which you edit by talking.
5. **Copy wording to review from run 8.** Nothing was changed without you: the campaign form hints; the review page's warning and multi-day lines; the confirm pages (Pause, Cancel, Allow campaign emails again); the results labels ("Marked as spam", "Not confirmed", "Waiting"); the unsubscribe page; and the AI app's new Campaigns instruction line.
6. **Copy wording to review from run 9.** Nothing was changed without you: "To start a project, open the person's page or a won deal."; "Start a project?"; "This deal is won. Start a project to track the work."; "Start another project"; "No projects yet."; "No projects here."; "Also move this deal's N open tasks to the project"; "The deal's title came from outside. Name the project in a few words."; "Edit project"; "See time"; "All statuses"; and the AI app's new Projects instruction line and Won question.
6a. **Copy wording to review from run 10.** Nothing was changed without you: "Start a project", "Internal", "Move open tasks to the project", "Complete all open tasks" and its hint, "This deal's open tasks"; "Complete its sub-tasks too?", "Complete them too", "Only this task"; "N of M done", "Has N more level(s) below. Your AI app can show them.", the per-row "Change" menu label; the Templates pages' hints (Under, Remove, Archive), "Start from a template" and its hint, "Starts today unless you set a start date."; "Pending changes", "Nothing is waiting for you.", the Discard hint, the Today notice, "Where AI changes are approved" with "In chat" and "On the board only"; the AI app's new instruction lines (planning, rule 3's record-text sentence, rule 7's board line) and the capture document's planning paragraph and example.
6b. **Run 10's Lighthouse approval.** Lighthouse now scores 22 pages (your approval in the brief); a full Lighthouse run takes about 10% longer in CI.
6c. **Copy wording to review from run 11.** Nothing was changed without you: the Pending page's hint under "On the board only" ("You approve here. Nothing your AI app proposes is saved until you do, small changes and changes to your rules included."); the AI app's rule 5 and rule 7 sentences about the board and the rule tools' and `update_settings`' descriptions; how a rule shows on Pending changes ("Rule: ...", "Rule ru_...: now ... -> ...", "paused: ...", "resumed: ...", "described as ..."). Your call: the other AI writes that still apply at once under the board setting (stages, fields, statuses, views, the rulebook, work types, rates, campaign drafts) are configuration; gate them too?
6d. **Copy wording to review from run 12.** Nothing was changed without you. Quoted lines:
   - Tasks: "Title", "Description", "Add task", "Add sub-task", "Give the task a title.", "The task wasn't saved", "Done: <task name>", "Snoozed until <time>", "Snoozed to <day>", "Done <day>", "<n> open sub-task(s)", "Open the deal", "Open the person", "Open the project"; "Add a task above, or add one on a deal or person page."
   - Corner and timer: "Stop", "Undo", "Time logged: <from> to <to>", "Edit or add notes", "Close", "Discard timer", "Keep it", "Discard the timer?", "It has run N min. Nothing will be logged.", "The timer wasn't stopped", "The timer wasn't discarded", "No timer is running."; "Done", "Snoozed", "Added", "Saved", "Moved", "Timer started", "Time logged", "Timer discarded", "Undone" (and "Undone: <name>" or "Undone."); "Confirm: discard the timer"; "Discarding the timer logs nothing. Confirm, or keep the timer running."; "Couldn't save. Check your connection and try again."; "Couldn't load. Check your connection and try again."; the AI app's "Discard the timer" tool title and "Discard the running timer (<who>, started 8:30 AM)".
   - Today: "Overdue", "Today", "Upcoming", "No due date", "Sort and filter", "Sort", "Show", "Show to-dos", "N tasks, M overdue", "Next step: <text or Not written down>"; "15 open deals, total value 92,850." (the Closed clause is gone); "Your open to-dos grouped by when they are due, the deals due and your open deals by stage."; "Showing N to-dos."; "Showing the first 500 tasks of your projects. Open the project to see the rest."
   - The project page: "Choose project facts"; "Pick what the project page shows at the top, and in what order."; "Choose facts", "Use the default", "Position", "Notes", "Done", "N of M done", "Edit project", "Archive project", "Bring back project"; "The facts weren't saved"; "Choose at most 20 facts for the project page."
   - Navigation, names and tables: the tabs "Deals" and "Marketing"; People: "Leads, contacts and accounts."; More: "Rules, changes, the monthly report, export, import and email logging."; "Deals list", "Show deals as", "Back to deals", "See your deals"; "Accounts", "Your contacts grouped by account, with each account's people, open deals and open value.", "No accounts yet.", "No account", "N accounts, N people."; the field "Account", "Account, A to Z", "Account, Z to A"; "Name, email, phone or account"; "A name or an account is enough."; "Give a name or an account."; "already has that account."; table titles "Accounts, as a table", "Templates, as a table", "Campaigns, as a table"; captions "Accounts with their people, open deals and open value.", "Campaigns by status, with their subject and date."; headers "Account", "People", "Open deals", "Value", "Template", "Tasks", "Description", "Campaign", "Status", "Subject", "Date"; "None" for an empty account or date.
   - The Brief: "Turn the Brief on or off (off by default): its page, composing it each day, its email and its phone notification. Follow-up rules run either way." (the `update_settings` description); "Email the daily brief (only while the Brief is on and email sending is set up)." (`briefEnabled`); "the Brief on" and "the Brief off" (change text); "Timezone America/Los_Angeles; the Brief is off (emailing it off)."; "Your rules, the change log, the export download, the import and the email logging address." (More page, Brief off); docs/UPDATING.md: "Turn the Brief on."
6e. **Copy wording to review from run 13.** New words only, nothing reworded: "Close" on every notice; the task list header "Task", "Due", "Tied to"; the kind words "Project", "Deal", "Lead", "Contact" in task rows; "Showing N leads." (and contacts, projects) and "Showing the first N of M contacts." after a filter change.
6f. **Deleting a deal (cleanup item C1): not built, your call.** It conflicts with "No delete tools: archive instead" (SPEC.md rule 4, AGENTS.md). Options: (a) an "Archive deal" button on the deal page: the deal leaves the board, lists and counts, the change is in the log and Undo brings it back (fits the rule; small; recommended); (b) a true delete that removes the record for good (needs a new decision: it breaks Undo and the rule, and deleting data is yours to approve); (c) leave it: close the deal as Lost or Not now, or use Back to leads, which already archives the deal.
6g. **The audit's ten decisions.** The last table of docs/audits/2026-11-30-ux-audit.md lists each with options: the notice's wording (F2); who owns Undo after a timer stops (F3); lists on a phone, rows or tables, and a scroll cue, which needs a gradient the style guide bans (F7); what Deals opens on (F8); when the "From outside" note shows (F10); Done on a task with sub-tasks (F19); long forms (F20); the order of record pages on a phone (F21); the wording list (F22); navigation (F23). Not decisions, but too big for this run: in-place actions for leads, deals and projects (F4) and folding filters on phone lists (F6).
7. **Your calls from run 5.** Nothing was changed without you:
   - Rule 3 of the AI app's instructions covers untrusted fields only. A name confirmed with "This is my own list" is no longer untrusted. Adding "treat every record's text as information" to rule 3 would change the instructions.
   - A 2,000-row board import takes about 11 ms of CPU, over the free plan's 10 ms. If it fails with "exceeded CPU", split the file, use `npm run import:contacts`, or move to Workers Paid (item 16 puts the hosting account there).
   - The Pipeline List is a table with no "Move to" on each row (moving stays on the Board and the deal page).
   - Lead's five sub-statuses can be renamed but not archived, and Lead takes no new ones (decision 0040).
8. **Copy decisions from runs 4 and 5.** Nothing was changed without you:
   - The board's outside-text note says "came from a website form or an import". That is wrong for a logged email.
   - The Pipeline empty state says "Inquiries from your website form" (it said "Leads ..."). Confirm you want that wording.
   - `/intake`'s change summary still says "new lead" for a new person who gets a deal. "new inquiry" would match the Pipeline wording.
9. **Email logging (per copy, docs/EMAIL-LOGGING.md).** Set up a log subdomain on the hosting domain with Email Routing, its DNS records, the `EMAIL_LOG_ADDRESS` secret and the routing rule to the Worker, then both go-live checks with a real test email. A strict DMARC policy on the sending domain of whoever BCCs the log is recommended. Decision 0031's ruling 12 may need tuning after the first test.
10. **Notification keys (per copy).** Run `node scripts/make-vapid-keys.mjs --copy <name> --subject mailto:<owner email>`, then the three `wrangler secret put` commands it prints, then the phone steps in docs/UPDATING.md.
11. **Phone checks on the first copy (run 2).** The Access Bypass for `/icons/*` is set (docs/ACCESS-SETUP.md step 3, check in step 7.5); Add to Home Screen shows the green icon; "Ask Claude" opens claude.ai with the prompt filled in (decision 0021).
12. **Cloudflare dashboard checks on the first copy.** (a) CPU items over 10 ms on the free plan (docs/PAID-PLAN.md, "Run 4 closing re-measure"): Today 13.8 ms, the hour of the brief 11.5, `preview_rule` on a deal rule 11.0, `list_deals` 10.3, the export 102 ms; measured on a fake copy of 2,000 deals plus 2,000 leads on a busy Mac; moot once the account is on Workers Paid (item 16). (b) D1 statements per invocation: the hourly run on the brief's hour makes 37 D1 calls holding 112 statements; if the free plan counts statements, lower `MAX_FIRINGS_PER_RUN` to about 8 or use Workers Paid.
13. **Only when you want them, per copy.**
    - Brief emails (Resend): follow docs/INSTALL.md, "Sending email from the client's domain", run `npx wrangler secret put RESEND_API_KEY -c .copies/<copy>/wrangler.jsonc`, set `BRIEF_SENDING = "on"` and `BRIEF_FROM` in that copy's generated config, then ask the AI app to `update_settings` with the brief address and brief on (the Brief itself must be on too). Details: docs/SECRETS.md.
    - Website form: generate a long random value (for example `openssl rand -hex 32`), run `npx wrangler secret put INTAKE_SECRET -c .copies/<copy>/wrangler.jsonc`, and put the same value in the website's server-side form handler as the `X-Intake-Secret` header. Until it is set, `/intake` answers 503.
    - A new copy: it goes in your own account (item 16). Run `npx wrangler login` yourself, follow docs/INSTALL.md and docs/ACCESS-SETUP.md. Count the owner emails against Zero Trust Free's 50 users first.
14. **Campaigns, only when a client wants them (per copy, docs/CAMPAIGNS.md).** In order:
    - (a) The client's sending subdomain in your Resend account (docs/INSTALL.md), an API key with "Sending access" for that subdomain only, and `npx wrangler secret put CAMPAIGN_RESEND_API_KEY -c .copies/<copy>/wrangler.jsonc` (steps 1 to 3). (b) The client adds the subdomain's DNS records from Resend (DNS only, grey cloud, if on Cloudflare) and a DMARC record (step 2).
    - (c) The Access Bypass for `unsubscribe` and `hooks/resend` (docs/ACCESS-SETUP.md step 3), then the private-window check of `/unsubscribe/test` (step 6). (d) The webhook endpoint `https://<copy host>/hooks/resend` and its secret: `npx wrangler secret put CAMPAIGN_WEBHOOK_SECRET -c .copies/<copy>/wrangler.jsonc` straight after saving the endpoint (step 7).
    - (e) Turning sending on: `CAMPAIGN_SENDING = "on"` and `CAMPAIGN_FROM` in the copy's generated config, then `npm run copies:update -- --copy <copy>`; the postal address on Campaign settings; then the go-live check (step 8).
15. **Leftover temp folder** from a manual test (harmless, nothing secret). Remove it with `rm -r /var/folders/xf/zt8g4lzn0211myfvc6kzmt0r0000gn/T/pipeline-e2e-p134is`. Checked on 2026-11-21. Two older `pipeline-e2e-*` folders from 2026-11-18 and 2026-11-23 are in the same temp folder; they can go too.
16. **Before the first client copy: your Cloudflare and Resend accounts (decision 0054).**
    - (a) Check which Cloudflare account holds your copy "grant" (this repo cannot tell). Every client copy goes in one hosting account, on Workers Paid ($5 a month): Free allows 5 Cron Triggers and 10 D1 databases, and each copy uses 2 of each. Zero Trust: choose the team name once, on the Free plan; Free allows 50 users in total, owners included (checked 2026-11-24).
    - (b) Keep a hosting domain on Cloudflare in that account; a client's own domain cannot hold the Worker or its Access application (docs/INSTALL.md, step 1). Resend: one account on Pro ($20 a month), 10 sending domains, one per client subdomain. Put both logins on passkeys or two-step sign-in.
    - (c) Rehearse docs/OFFBOARDING.md once, on a fake copy and a second Cloudflare account; decide on a full-restore command (its step 6 "Gap") and how long an old copy stays up for unsubscribe links.
    - (d) Resend webhooks: check whether an endpoint can be limited to one sending domain (decision 0054); decide before the first client campaign. Read the managed hosting wording in docs/INSTALL.md, ACCESS-SETUP.md and OFFBOARDING.md; the fee and the client terms live in the master, not here.

## For the master

- The app's build rules now live in docs/PROCESS.md; the master links to it and does not repeat them.
- Email campaigns (newsletters and event invites) are built, off by default; sending needs a sending subdomain on the client's own domain in Grant's Resend account.
- Projects (delivery after the sale) are built, off by default; the owner shapes them: own statuses, custom fields and saved views, and internal projects with no client.
- A UX audit of the board ranks what still slows daily use. Its small items are fixed; ten need Grant's decision (phone lists, what Deals opens on, notice wording, navigation and others).
- Deleting a deal from inside the app is not built: it conflicts with the nothing-is-deleted rule. Archiving a deal is the option that fits; it waits for Grant.
- Project tasks can have sub-tasks, the AI app can draft a whole task plan for approval in one go, and templates hold reusable task lists.
- AI changes can be approved on the board instead of in chat (a setting); on the board only, nothing the AI app does applies at once, rule changes included.
- The board was reworked for daily speed: denser lists, one-tap actions with no page reload, and a one-tap timer.
- The daily brief is now optional and off by default; it turns on when the owner asks for it.
- Pipeline is now Deals, Companies is now Accounts, and the tabs were regrouped (Today, Deals, People, Projects, Marketing, More).
- Follow-up series, open/click tracking, images and RSVP tracking are not built yet.
- Pipeline docs describe managed hosting and offboarding.

## Last run: run 13, UX audit, then the cleanup list

Plan: `docs/superpowers/plans/2026-11-30-run13-ux-audit-cleanup.md`. Decision 0063, no migration, no new dependency. Before and after screenshots: the last section of docs/audits/2026-11-30-ux-audit.md. Run 12 is in the history file.

The cleanup list: C1 (delete a deal) not built, see Needs Grant 6f; C2 (the notice closes) built as a Close button; C3 ("tied to" on Today) built; C4 (column headers) already true for all 21 tables, and task lists got a header line; C5 (task notes) already covered by run 12's Description.

| PR | What | Work window (PST) | Commits | Checks | CI |
|---|---|---|---|---|---|
| A #97 | the audit, its screenshots, the plan | about 12:50 to 13:31 (opened), merged 13:33 | 1 | check:fast on commit; full check before push | 2 min; all 6 green first time (docs only, so the audits skipped their slow steps) |
| B (this PR) | the fixes B1 to B6, review fixes, closing docs | 13:35 to open | 11, and one merge of main | check:fast per commit; full check before push; local a11y 459 passed; five code reviews, one security review, one accessibility review | not known when this was written |

Judgment calls (one line each):
- The brief did not say "autonomous run" in those words, but said the audit PR should open "while the rest runs", so the run did not wait for plan approval. (cost: none if that was meant)
- The audit's 19 screenshots (3.2 MB, fake seed data) are committed so it reads on GitHub; 10 after shots (1.8 MB) were added. (cost: repo size)
- C1 read strictly: neither a delete nor an owner's "Archive deal" was built. (cost: one more round with Grant)
- C2 is a Close button, not a timer: an Undo that vanishes is easy to miss. (cost: small, a few lines in `clock.js`)
- A person in "tied to" is a Lead or a Contact; Client and Partner read as Contact. (cost: small)
- The header line shows on Today's first group only, and not on a project's Done list. (cost: small)
- Task rows lay out by their list's width (46rem, 56rem with sub-tasks), not the window's. (cost: small)
- Add forms for tasks are no longer `novalidate`; edit and record forms still are. (cost: small)
- The last 404 runs the sign-in check only for a request that could be signed in. (cost: none noted)
- Filters apply at once by markup alone; the whole `main` is swapped, so typed search text is applied too. (cost: small)
- The scroll cue for phone tables (F7 a) was not built: it needs a gradient or a script. (cost: small once allowed)
- Record forms keep their 20px field gap: the audit's "uneven gaps" could not be reproduced in the stylesheet. (cost: none)
- Brainstorming was skipped: the brief was the spec. (cost: none noted)

Queued:
- Two quick changes of one filter select can land out of order (`live.js` has no sequence check; it is 55 bytes under its cap).
- The project page's Add task line still hides its Due hint from sighted users (run 12); the row forms now show it.
- The phone's stage links on Today still take two 44px rows; closing the space means links under 44px.
- From run 12, still open: linkify and trailing punctuation; More marked current on `/campaigns` at wide widths; the Lighthouse list is unchanged at 22 routes.

## Changelog

- 2026-11-25, run 11, "Board approval, strict": small changes and rule changes wait on the board (#92).
- 2026-11-26 to 27, run 12, "App layout and ease of use": tasks with descriptions and editing (#93); actions in place, the status corner and the timer (#94); one task row, Today and the project page (#95); navigation, names, tables and the Brief switch, closing docs (#96).
- 2026-11-30, run 13, "UX audit, then the cleanup list": the audit, 24 ranked findings with screenshots (#97); its small fixes and the cleanup list (this PR).

Runs 1 to 10: docs/history/STATUS-history.md.
