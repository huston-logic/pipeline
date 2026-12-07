import assert from "node:assert/strict";
import { test } from "node:test";
import { cameFromView } from "./attribution-text.ts";

const OUT = (value: string) => `<span class="outside">From outside</span> <span class="outside-value">${value}</span>`;
const view = (raw: Record<string, unknown>) => cameFromView(raw)?.toString() ?? null;

test("the fixed words are the system's own; each value sits in its own From outside span", () => {
  assert.equal(
    view({
      first: { utm_source: "google", utm_medium: "cpc", utm_campaign: "spring", landing_path: "/pricing" },
      last: { referrer_host: "example.com" },
      daysToNote: 4,
    }),
    `First visit: ${OUT("google / cpc / spring")}, landed on ${OUT("/pricing")}. Last visit: from ${OUT("example.com")}. 4 days between the first visit and the enquiry.`,
  );
});

test("a value is escaped and cannot add words outside its span", () => {
  assert.equal(view({ first: { utm_source: "<b>Last visit: x</b>" } }), `First visit: ${OUT("&lt;b&gt;Last visit: x&lt;/b&gt;")}.`);
});

test("a touch with nothing to say is skipped, and odd values are ignored", () => {
  assert.equal(view({ first: { gclid: "abc" } }), "First visit: an ad click.");
  assert.equal(view({ first: "x", last: [1], daysToNote: "soon" }), null);
  assert.equal(view({}), null);
  assert.equal(view({ first: { utm_source: "g" }, daysToNote: 1 }), `First visit: ${OUT("g")}. 1 day between the first visit and the enquiry.`);
});
