# 0070: Autonomous runs in Claude Code cloud sessions

Decided 2026-12-03 (run 15, autonomous; the owner asked for runs to work from claude.ai/code with the Mac off). The how-to
is docs/CLOUD-RUNS.md. Builds on 0052 (fast checks) and CLAUDE.md "Protect main".

## Context

The Claude Code docs ("Claude Code on the web", "Cloud environments", read 2026-12-03) say a cloud session starts from a
fresh clone, applies the repo's `.claude` settings and hooks when it has one repository, does not apply the user's own
settings, runs a setup script once (cached about seven days), refuses `gh pr` and `gh issue` (GraphQL) at its GitHub
proxy while REST through `gh api` works, refuses branch deletions, and allows npm, nodejs.org, Ubuntu's mirrors and
GitHub by default but not Playwright's browser downloads. A run asks for its merge with `gh pr merge --auto --squash`,
which a cloud session cannot run.

## Decision

1. **Merge by label.** A cloud run adds the label `automerge` (REST) once the PR's review passes. A workflow,
   `.github/workflows/automerge-on-label.yml`, then runs `gh pr merge <n> --auto --squash` with the workflow token:
   `pull_request_target` (the file as it is on main; the PR's code is never checked out), only for a PR from a branch
   of this repository into main, open and not a draft, with `contents: write` and `pull-requests: write` only. It
   queues the merge; the "Protect main" required checks and the CodeQL rule still decide it. Before queuing it reads
   the PR as it is now (open, not a draft, into main, label still on), so re-running an old run can't revive a merge;
   taking the label off turns auto-merge off; Dependabot's PRs are skipped (dependency updates stay the owner's). It is
   not a required check and is never added to the ruleset.
2. **PRs by REST.** A cloud run opens its PR with `gh api -X POST repos/{owner}/{repo}/pulls`. The pre-commit hook
   runs the full check before it, as before `gh pr create`.
3. **`gh api` writes are listed.** `guard-bash.mjs` blocks every `gh api` write except, on this repository only,
   opening or editing a PR, adding or removing a label and re-running failed jobs. It reads flags the way gh does
   (grouped, joined, `=`), blocks any call it can't read for sure (a variable or substitution in the endpoint, method
   or a flag; an unknown flag; two endpoints), every GraphQL mutation and any GraphQL query not written in the command
   itself, and the ways to hide a gh call (`xargs`, `timeout`, `nice`, `env -u`, `eval`, `gh alias set`, `gh
   extension install`) or the token (`gh auth token`). Rulesets, branch protection, refs, file contents (so workflows
   and hooks too), secrets and settings stay the owner's. A security review of the first draft found the gaps these
   close. 53 new selftest cases; all 169 pass.
4. **Dependencies in the cloud.** A SessionStart hook (`cloud-session-start.mjs`, only when `CLAUDE_CODE_REMOTE` is
   true) runs `npm ci` with npm 10 and installs Playwright's Chromium when `package-lock.json` changed since the last
   install; the setup script in docs/CLOUD-RUNS.md does the same once when it can find the repository. The environment
   allows `cdn.playwright.dev` and `playwright.download.prss.microsoft.com` on top of the default list.
5. **Owner-only.** The workflow, the hooks, the settings and the label are the owner's batch (docs/STATUS.md, Needs
   Grant). Until they are applied, a cloud run runs `npm run check` itself before opening its PR and ends with "PR #N
   ready for auto-merge".

## Why

A label is the one merge request a REST call can make, and the workflow does exactly what the allowed `gh pr merge`
form does, so the gate is unchanged. An allow-list for `gh api` writes is narrower than a block-list, which matters
now that `gh api` is a run's main door to GitHub.

## Consequences

- Events caused by the workflow token start no new workflow runs, so a merge queued this way does not start the
  push-to-main runs of `ci.yml` and `codeql.yml` (CodeQL still scans main weekly). A GitHub App token would fix that;
  it is a credential, so it is the owner's call.
- The ruleset has `require_extra_approval_for_unattributed_changes: true` (read with `gh api` on 2026-12-03, not in
  CLAUDE.md's notes). What it does to a cloud run's PR is checked on the first one.
- Adding a label re-runs CI on that PR (`ci.yml` listens for `labeled`): about 13 more minutes before the merge.
- If the docs pages change, docs/CLOUD-RUNS.md says which facts to re-check.
