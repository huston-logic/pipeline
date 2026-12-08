# Autonomous runs in a Claude Code cloud session

How a run works from claude.ai/code (or the Claude app) with the Mac off. Everything in CLAUDE.md "Autonomous runs"
and docs/PROCESS.md still holds; this page lists only what differs. Written on 2026-12-03 from the Claude Code docs
pages "Claude Code on the web" and "Cloud environments" as they read that day (decision 0070). Re-check them if
something here stops matching.

## What stays the same

- A cloud session starts from a fresh clone of this repository. With **one** repository in the session, the repo's
  `.claude/settings.json`, its hooks, agents and skills, CLAUDE.md and AGENTS.md all apply. A session with several
  repositories skips the repo settings and hooks, so always start a run with this repository alone.
- Your own `~/.claude/settings.json` and `~/.claude/CLAUDE.md` stay on the Mac and do not apply.
- The hooks still block commits and pushes on main, force pushes, `--no-verify`, merges, deploys and owner-only paths,
  and still run `check:fast` on commit and the full `npm run check` on push.
- The "Protect main" ruleset is GitHub's, not the session's: the four required checks (`check`, `a11y`, `lighthouse`,
  `dependency-review`) and the CodeQL rule gate every merge exactly as they do now. Nothing in the cloud can skip them.
- Merging deploys nothing. `copies:*` and `import:contacts` for real stay yours (they need your wrangler login, which a
  cloud session never has).

## What differs

| On the Mac | In a cloud session |
|---|---|
| `gh pr create`, `gh pr view`, `gh pr merge --auto --squash` | `gh pr` and `gh issue` fail (403): they use GitHub's GraphQL API, which the cloud's GitHub proxy refuses whatever the token. `gh api` (REST) works. |
| Ask for the merge with `gh pr merge <n> --auto --squash` | Add the label `automerge`; the `automerge-on-label` workflow then queues the same squash auto-merge. |
| The ccd PR tools watch CI | Read the checks with `gh api`; per CLAUDE.md, don't wait on CI. |
| The in-app browser and Chrome | Headless only: Playwright's Chromium for `test:a11y` and `screenshots`; Chrome for Testing is preinstalled for Lighthouse. Lighthouse still stays a CI job. |
| Branches can be deleted | The proxy refuses branch deletions: leave merged or closed branches for GitHub's "Automatically delete head branches" or for you. |

Commits carry a `Claude-Session:` trailer that links the session; leave it.

### The commands (write the PR body to a file first with the Write tool)

```bash
gh api -X POST repos/{owner}/{repo}/pulls -f title="feat: ..." -f head=feat/short-name -f base=main -F body=@/path/to/pr-body.md
```

```bash
gh api -X POST repos/{owner}/{repo}/issues/<number>/labels -f "labels[]=automerge"
```

```bash
gh api "repos/{owner}/{repo}/commits/<sha>/check-runs?per_page=100" --jq ".check_runs[] | [.name, .status, .conclusion] | @tsv"
```

```bash
gh api -X PATCH repos/{owner}/{repo}/pulls/<number> -f state=closed
```

The third one lists a commit's checks; `<sha>` is the commit you pushed (`git rev-parse HEAD`). The last one closes a
proof PR ("PROOF - DO NOT MERGE"). `{owner}/{repo}` is filled in by `gh` from the git remote; if
it can't read the remote, write the repository's name in full. To re-run Lighthouse after a `NO_NAVSTART`:
`gh api -X POST repos/{owner}/{repo}/actions/runs/<run id>/rerun-failed-jobs`.

### When the merge happens

Add `automerge` only once the PR's review has passed (the same moment you would run `gh pr merge --auto --squash` on
the Mac). Adding any label re-runs CI on that PR (`ci.yml` listens for `labeled`), so the merge comes after one more
full run, about 13 minutes. GitHub merges only when all four required checks pass and CodeQL has no blocking alert.
To stop a queued merge, take the label off: the workflow then turns auto-merge off. The workflow skips Dependabot's
PRs, so dependency updates stay yours to merge.

Two things to know about a merge done this way:

- The workflow token queues it, and GitHub starts no new workflow runs for events that token causes. So the merge into
  main does not start `ci.yml`'s or `codeql.yml`'s push-to-main runs. CodeQL still scans main every Monday. The
  required checks on the PR itself are unchanged. If you want main audited after every merge, the choices are a GitHub
  App token for the workflow (a credential, your call), or a `workflow_dispatch:` trigger on `ci.yml` and `codeql.yml`
  so you can start them by hand from the Actions tab (a workflow change, also your call; neither has one today).
- The ruleset reads `require_extra_approval_for_unattributed_changes: true` (seen with `gh api` on 2026-12-03; it is
  not in CLAUDE.md's notes). If the first cloud PR waits for an approval, that is why: approve it on the PR page, then
  tell me so the setting is described in CLAUDE.md.

### Before the owner batch is applied

Today's hooks don't treat `gh api ... /pulls` as opening a PR, so a cloud run must run `npm run check` itself before
it opens one, and nothing stops a `gh api` write to settings. The batch (Needs Grant in docs/STATUS.md) adds both
guards, the `automerge` workflow and the label. With it, `gh api` may only read, open or edit this repository's PR,
add or remove a label and re-run failed jobs; everything else it writes is blocked, comments included. Write each
`gh api` call out in full with fixed words: a variable, `$(...)` or an unknown flag in it is blocked too (a PR body
from a file, `-F body=@file`, is fine). Until it is applied, a cloud run ends with "PR #N ready for
auto-merge" and you queue the merge from the Mac or the GitHub app.

## The cloud environment

Create it once at claude.ai/code (environment settings):

- **Repository:** this one, connected through the Claude GitHub App.
- **Network access:** Limited, with "Allow package managers" ticked. That list already has the npm registry,
  nodejs.org and Ubuntu's apt mirrors; GitHub goes through its own proxy at every level. Add these two under "Allowed
  domains", for Playwright's Chromium (used by `test:a11y`, `screenshots` and the in-place browser tests):

  ```text
  cdn.playwright.dev
  playwright.download.prss.microsoft.com
  ```

- **Environment variables:** `WRANGLER_SEND_METRICS=false` (no usage reports from wrangler). Nothing secret: anyone who
  uses the environment can read these, and a run needs no secret.
- **Setup script:** paste this. It runs once as root before Claude starts and the result is kept for about seven
  days. The docs don't say where the repository is when it runs, so it installs only when it finds it; otherwise the
  SessionStart hook in the owner batch installs on the first session.

```bash
#!/bin/bash
# huston-logic pipeline engine: cloud environment setup (docs/CLOUD-RUNS.md).
set -uo pipefail

echo "Node $(node -v), npm $(npm -v)"
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 19) ? 0 : 1)' \
  || echo "WARNING: this repo needs Node 22.19 or later; the checks will fail on $(node -v)."

npx --yes npm@10.9.9 --version > /dev/null || true

REPO="$(git rev-parse --show-toplevel 2> /dev/null || true)"
if [ -n "$REPO" ] && [ -f "$REPO/package-lock.json" ]; then
  cd "$REPO"
  npx --yes npm@10.9.9 ci
  npx playwright install chromium \
    || echo "WARNING: Playwright's Chromium did not install; allow cdn.playwright.dev and playwright.download.prss.microsoft.com."
  sha256sum package-lock.json | cut -d ' ' -f 1 > node_modules/.cloud-lock-sha256
else
  echo "Repository not found from $(pwd): the SessionStart hook installs the dependencies when the session starts."
fi
```

The preinstalled Node 22 is first on `PATH`; if the warning shows an older 22, tell Claude in the first message to put
a newer one first (the docs say other versions live in `/opt/node20`, `/opt/node21`, `/opt/node22`). The machine has
about 4 CPUs and 16 GB; the full check should take a few minutes, inside the hook's 10-minute limit.

## Checklist for your first cloud run

1. On the Mac, apply the owner batch (run 15's script; docs/STATUS.md, Needs Grant, says where it is), run
   `node .claude/hooks/selftest.mjs` (last line `All N passed`; N is 169 with the batch), and let Claude open and merge its PR as usual. Then create the `automerge` label (the batch's
   last command).
2. In GitHub, Settings > General: "Allow auto-merge" is on (it must be, for `--auto`), and turn on "Automatically
   delete head branches" so finished branches go away.
3. At claude.ai/code, create the environment above and start a session with this repository only.
4. First message, a dry run: "Run `node -v`, `node .claude/hooks/selftest.mjs` and `npm run check`, then try
   `gh api -X PUT repos/{owner}/{repo}/rulesets/1` and tell me it was blocked." (1 is a made-up id: the hook must stop
   the command before it reaches GitHub.) Expect Node 22.19 or later, all
   selftest cases passing, the check green and the PUT blocked.
5. A small real PR end to end, for example a one-line docs fix: branch, commit, push, open the PR with `gh api`, wait
   for its review, add `automerge`, and watch it merge after the checks. Note whether it asked for an approval.
6. Then start the run with your usual words plus: "This is a cloud run: follow docs/CLOUD-RUNS.md." Start cloud
   sessions on main or on a branch Claude made: when the lockfile changed, the session's first act is `npm ci`, which
   runs install scripts before any hook can check them.
7. Close the laptop. Sessions keep running; one that sits idle for a while pauses and resumes when you open it
   (shell commands and subagents that were running then do not come back, so ask Claude to check where it was).
