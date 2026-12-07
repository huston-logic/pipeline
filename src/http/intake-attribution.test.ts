import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanAttribution } from "./intake-attribution.ts";

const sender = {
  first: { at: "2026-11-01T10:00:00.000Z", landing_path: "/pricing", utm_source: "google", utm_medium: "cpc", gclid: "abc123" },
  last: { at: "2026-11-05T10:00:00.000Z", referrer_host: "example.com", utm_campaign: "spring" },
  daysToNote: 4,
};

test("the sender's shape round-trips", () => {
  assert.deepEqual(cleanAttribution(sender), sender);
});

test("anything but an object with a usable first touch is null", () => {
  for (const raw of [null, undefined, [], [sender], 7, "text", true, {}, { first: "x" }, { first: [] }, { first: {} }, { last: sender.first }]) {
    assert.equal(cleanAttribution(raw), null, JSON.stringify(raw));
  }
});

test("unknown keys, nested objects and non-text values are dropped", () => {
  const cleaned = cleanAttribution({
    first: { utm_source: "google", nested: { a: 1 }, utm_medium: ["cpc"], utm_term: 5, extra: "x" },
    other: "x",
    daysToNote: "soon",
  });
  assert.deepEqual(cleaned, { first: { utm_source: "google" } });
});

test("values lose control characters and line breaks, and are cut to 200 characters", () => {
  const cleaned = cleanAttribution({ first: { utm_source: "a\u0000b\r\nc\u001b", utm_campaign: "z".repeat(10_000) } });
  assert.deepEqual(cleaned, { first: { utm_source: "ab c", utm_campaign: "z".repeat(200) } });
});

test("format and bidi characters are removed too", () => {
  const cleaned = cleanAttribution({ first: { utm_source: "goo\u202Egle\u200B\u2028x\u2029y" } });
  assert.deepEqual(cleaned, { first: { utm_source: "googlexy" } });
});

test("a __proto__ key is ignored and pollutes nothing", () => {
  const raw = JSON.parse('{"__proto__":{"polluted":"yes"},"first":{"__proto__":{"x":"y"},"utm_source":"google"}}') as unknown;
  const cleaned = cleanAttribution(raw);
  assert.deepEqual(cleaned, { first: { utm_source: "google" } });
  assert.equal(Object.hasOwn(cleaned?.first ?? {}, "__proto__"), false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("at must be a date time, else it is dropped", () => {
  assert.deepEqual(cleanAttribution({ first: { at: "yesterday", utm_source: "google" } }), { first: { utm_source: "google" } });
  assert.deepEqual(cleanAttribution({ first: { at: "2026-11-01", utm_source: "g" } }), { first: { at: "2026-11-01", utm_source: "g" } });
});

test("daysToNote is a whole number from 0 to 3650, else dropped; an empty last is dropped", () => {
  for (const days of [-1, 3651, 1.5, "3", null, Number.NaN]) {
    assert.deepEqual(cleanAttribution({ first: { utm_source: "g" }, daysToNote: days }), { first: { utm_source: "g" } }, String(days));
  }
  assert.deepEqual(cleanAttribution({ first: { utm_source: "g" }, last: { bad: "x" }, daysToNote: 0 }), { first: { utm_source: "g" }, daysToNote: 0 });
});
