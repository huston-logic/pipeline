import assert from "node:assert/strict";
import { test } from "node:test";
import { cameFromText } from "./attribution-text.ts";

test("the first and last touch are told in plain words", () => {
  assert.equal(
    cameFromText({
      first: { utm_source: "google", utm_medium: "cpc", utm_campaign: "spring", landing_path: "/pricing" },
      last: { referrer_host: "example.com" },
      daysToNote: 4,
    }),
    "First visit: google / cpc / spring, landed on /pricing. Last visit: from example.com. 4 days between the first visit and the enquiry.",
  );
});

test("a touch with nothing to say is skipped, and odd values are ignored", () => {
  assert.equal(cameFromText({ first: { utm_source: "google" } }), "First visit: google.");
  assert.equal(cameFromText({ first: { gclid: "abc" } }), "First visit: an ad click.");
  assert.equal(cameFromText({ first: "x", last: [1], daysToNote: "soon" }), null);
  assert.equal(cameFromText({}), null);
  assert.equal(cameFromText({ first: { utm_source: "g" }, daysToNote: 1 }), "First visit: g. 1 day between the first visit and the enquiry.");
});
