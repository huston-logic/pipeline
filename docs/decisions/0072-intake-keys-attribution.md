# 0072: /intake keys, and the ad source and attribution as outside text

Decided 2026-12-07 (run 17, autonomous; the website's server now sends a payment key, a source and an attribution).

## Context

Two things went wrong with /intake. The website can post the same payment twice (a retry, a double click, two requests
at once), and the old ten-minute same-message rule did not cover a changed message or a race. And the site's server
now posts `source` (a short summary such as "google / cpc") and `attribution` (the first and last ad touch), built from
a cookie the visitor can forge. /intake kept `source` on a new contact only and ignored `attribution`.

## Decision

This amends decision 0012's duplicates rule: with a key, the key decides instead of the ten-minute same-message rule.

- **Key** (task A1, migration 0031): an optional `key`, 1 to 200 characters of letters, digits and `. _ : ~ -`. Only a
  SHA-256 hash is stored, in `intake_keys` (`key_hash`, `deal_id`, `received_at`), in the same batch as the deal, so a
  second post at the same moment fails the whole change and answers 200 (and logs the fixed event `intake_key_repeat`).
  The hash is of the key bound to the email (`key`, a newline, the email in lower case), so a site that reuses a key
  for a different visitor still makes a record. It is unsalted SHA-256 by choice: payment ids are high-entropy and
  `intake_keys` is not exported. The key row has no audit row and undo never touches it: an undone record's key stays
  used. Keys are kept with no purge. A post with a key skips the ten-minute rule.
- **Source and attribution** (task A2, migration 0032): `deals.source` (text) and `deals.attribution` (JSON), set by
  /intake only. `source` is the posted one (at most 60 characters, a longer one is still a 400); a post without
  `source` leaves the deal's null, and a new contact's `source` is still "website form". An existing contact is never
  changed. `source` and every attribution value lose control, format (bidi marks, zero-width) and line or paragraph
  separator characters. `attribution` is cleaned key by key (`src/http/intake-attribution.ts`): only the sender's keys,
  text values cleaned that way and cut to 200 characters, `at` a date, `daysToNote` a whole number 0 to 3650;
  anything else is dropped, and nothing usable left means null. A bad attribution never fails a post.
- Both are outside text: the deal's `untrusted_fields` lists `source` and `attribution` when they are set, MCP deal items
  return them with those names in `untrusted_fields`, the board labels them "From outside" ("Ad source", "Came from"),
  and no summary, headline, title, link or prompt holds them.
- In deals views the source shown and filtered on is the deal's own when set, else the person's; it counts as outside
  when the one shown is outside.

## Why

A key is the only thing that really names a payment, and a hash is enough to match it, so a key never has to be shown,
exported or logged. The source and attribution are only as honest as a visitor's cookie, so they get the same treatment
as every other form field: stored, labelled, never read as instructions.

## Consequences

- `intake_keys` grows by one small row per keyed post, forever; the owner can decide on a purge later. The same goes
  for the source and attribution on a deal: how long to keep them is left to the owner (no rule trims them).
- No record action sets either deal column, so a proposal never carries them; copies and imports leave them null.
- `deals` snapshots in the audit log gain the two columns, so an undo of a /intake change removes them with the deal.
