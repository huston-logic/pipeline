# 0073: Website records, and the By source view

Decided 2026-12-07 (run 17, autonomous; FR-19 lives in the owner's "09 Feature Requests" doc and SPEC.md's /intake line).

- The deal value is a checked number kept as a plain field, not in `untrusted_fields` (owner to confirm).
- Without a key the repeat rule compares message, details, kind and value.
- `deal.source` is set only when the post also carries a usable attribution or a kind; a source alone writes what it always did.
- "By source" stays a reserved view name in every copy, even while the view is hidden.

## Context

Run 17 lets the owner's website send more than a contact-form inquiry to `/intake`: quote requests, gift card sales
and bookings, with a value. The site also posts the ad source a visitor came from (decision 0072 stores it on the
deal). The owner wants to see which sources bring deals.

## Decision

- `/intake` takes an optional `kind`: `inquiry`, `quote`, `gift_card_sale` or `booking` (blank or missing is today's
  plain inquiry; anything else is a 400). The deal title is `<name> <words>` with fixed words (inquiry, quote request,
  gift card sale, booking) and the activity summary is fixed too (Form submission, Quote request, Gift card sale,
  Booking). The kind is kept in the activity's data; the posted words are never in a title or summary.
- An optional `value` is a number from 0 to 100,000,000 with at most 2 decimals. Float noise from a site's arithmetic
  (for example 19.990000000000002) is rounded to cents; a real third decimal is a 400.
- An optional `details` (at most 5,000 characters) is stored after the message, a blank line between, in the
  activity's `untrusted_text`. It is outside text like the message.
- Every kind lands as an open deal in the first open stage and is never Won, even a paid gift card sale. Whether a paid
  record should be Won on arrival is the owner's call and is queued, not decided here.
- "By source" is a built-in Deals view at `/pipeline?view=source` (no views row, no migration, no setting): every open
  deal as a table (Cards available), sorted by the shown source A to Z ignoring case, deals with none last, ties newest
  first. The shown source is the deal's own when set, else the person's, labelled as outside text as in the other
  deals views. Columns: deal, person, source, stage, value, created. `source` is also a sort (default A to Z) for saved
  deals views. Its switch item shows only while a live deal has its own source.

## Why

The posted words are outside text, so titles and summaries use fixed words and the rest goes in labelled fields. A
built-in view needs no setup, and hiding the item until it has data leaves a copy that never gets a source unchanged.
The Lighthouse list keeps its slot count: this is the same kind of page as the List.

## Consequences

- A copy with no sourced deal sees no change; the page still answers if opened by address.
- The switch makes one cheap `EXISTS ... LIMIT 1`-style read, on the deals module only.
- The paid-record question (Won or open) stays open for the owner.
- Migration 0033 adds a partial index (`deals_sourced`) so the switch check stays cheap on every Deals page.
