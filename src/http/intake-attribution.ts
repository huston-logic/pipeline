// The ad attribution a website's server posts with an enquiry (run 17, decision 0071). The visitor can forge the
// cookie it is built from, so every value is outside text: cleaned key by key, never trusted, never an error.
export const TOUCH_KEYS = [
  "at",
  "landing_path",
  "referrer_host",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
] as const;

export type TouchKey = (typeof TOUCH_KEYS)[number];
export type Touch = Partial<Record<TouchKey, string>>;
export interface IntakeAttribution {
  first: Touch;
  last?: Touch;
  daysToNote?: number;
}

const VALUE_MAX = 200;
// Controls, format characters (bidi marks and overrides, zero-width) and the Unicode line and paragraph separators.
export const INVISIBLE = new RegExp("[\\p{Cc}\\p{Cf}\\u2028\\u2029]", "gu");
const DATE_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanTouch(raw: unknown): Touch | null {
  if (!isPlainObject(raw)) return null;
  const touch: Touch = {};
  for (const key of TOUCH_KEYS) {
    const value = Object.hasOwn(raw, key) ? raw[key] : undefined;
    if (typeof value !== "string") continue;
    const cleaned = value.replace(/[\r\n\t]/g, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim().slice(0, VALUE_MAX).trim();
    if (cleaned === "") continue;
    if (key === "at" && !(DATE_TIME.test(cleaned) && !Number.isNaN(Date.parse(cleaned)))) continue;
    touch[key] = cleaned;
  }
  return Object.keys(touch).length === 0 ? null : touch;
}

/** The cleaned attribution, or null when nothing usable is left. Never throws. */
export function cleanAttribution(raw: unknown): IntakeAttribution | null {
  if (!isPlainObject(raw)) return null;
  const first = cleanTouch(Object.hasOwn(raw, "first") ? raw.first : undefined);
  if (first === null) return null;
  const result: IntakeAttribution = { first };
  const last = cleanTouch(Object.hasOwn(raw, "last") ? raw.last : undefined);
  if (last !== null) result.last = last;
  const days = Object.hasOwn(raw, "daysToNote") ? raw.daysToNote : undefined;
  if (typeof days === "number" && Number.isInteger(days) && days >= 0 && days <= 3650) result.daysToNote = days;
  return result;
}
