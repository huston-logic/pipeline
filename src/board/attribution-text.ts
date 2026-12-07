// The deal page's "Came from" line: the stored ad attribution in plain words. Every value in it is outside text, so
// the caller shows the result only through labelled(..., true).
const CLICK_IDS = ["gclid", "gbraid", "wbraid", "fbclid", "msclkid"];

const text = (touch: Record<string, unknown>, key: string): string | null => {
  const value = Object.hasOwn(touch, key) ? touch[key] : undefined;
  return typeof value === "string" && value !== "" ? value : null;
};

function touchText(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const touch = raw as Record<string, unknown>;
  const campaign = ["utm_source", "utm_medium", "utm_campaign"].map((key) => text(touch, key)).filter((part): part is string => part !== null);
  const parts: string[] = [];
  if (campaign.length > 0) parts.push(campaign.join(" / "));
  const host = text(touch, "referrer_host");
  if (host !== null) parts.push(`from ${host}`);
  if (parts.length === 0 && CLICK_IDS.some((key) => text(touch, key) !== null)) parts.push("an ad click");
  const landing = text(touch, "landing_path");
  if (landing !== null) parts.push(`landed on ${landing}`);
  return parts.length === 0 ? null : parts.join(", ");
}

/** One plain sentence or two about the first and last touch, or null when there is nothing to say. */
export function cameFromText(attribution: Record<string, unknown>): string | null {
  const first = touchText(attribution.first);
  const last = touchText(attribution.last);
  if (first === null && last === null) return null;
  const sentences = [...(first === null ? [] : [`First visit: ${first}.`]), ...(last === null ? [] : [`Last visit: ${last}.`])];
  const days = attribution.daysToNote;
  if (typeof days === "number" && Number.isInteger(days) && days >= 0) sentences.push(`${days} ${days === 1 ? "day" : "days"} between the first visit and the enquiry.`);
  return sentences.join(" ");
}
