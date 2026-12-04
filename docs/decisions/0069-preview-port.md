# 0069: `npm run preview` moves to port 4831

Decided 2026-12-03 (run 15, autonomous; the brief asked for a free fixed port).

## Context

`npm run preview` ran on 4822, the port the site template's own preview uses (it also uses 4823 for its tracking
tests). `npm run test:a11y` and `npm run screenshots` start the preview through Playwright, which locally reuses any
server already answering on its port. With the site template's preview running, this repo's tests could scan the
other site, and the other way round. Run 14 queued it.

## Decision

`npm run preview` uses port 4831, so the accessibility check, the screenshots and Lighthouse (which all start the
preview) use it too: `package.json`, `playwright.config.ts`, `playwright.screenshots.config.ts`, `lighthouserc.cjs`,
`scripts/dev.mjs`, README and CLAUDE.md. `npm run dev` stays on 4821. 4831 was free on the owner's Mac on 2026-12-03 and
is used by none of the sibling repos in ~/Code. The Playwright skill's line is an owner-only path, so it goes in the
run 15 batch.

## Why

A fixed port keeps the commands and docs simple; one no other repo uses removes the clash. Local runs still reuse a
server already on the port (that is Playwright's `reuseExistingServer`), so CLAUDE.md now says to check the port first.

## Consequences

- CI is unchanged in behaviour: its jobs start the preview on the new port the same way.
- A preview left running by an interrupted local test run still blocks the next run on its port; CLAUDE.md's rule
  stands: say what is using the port instead of killing it.
