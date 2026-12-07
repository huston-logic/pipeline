// The deal page's "Came from" line: the stored ad attribution in plain words. Every value in it is outside text, so
// each one sits in its own "From outside" span and only the fixed words around them are the system's own.
import { type Html, html } from "./html.ts";
import { labelled } from "./parts.ts";

const CLICK_IDS = ["gclid", "gbraid", "wbraid", "fbclid", "msclkid"];

const text = (touch: Record<string, unknown>, key: string): string | null => {
  const value = Object.hasOwn(touch, key) ? touch[key] : undefined;
  return typeof value === "string" && value !== "" ? value : null;
};

/** "google / cpc", then "from <host>", then "landed on <path>": fixed words outside, each value in its own span. */
function touchView(raw: unknown): Html | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const touch = raw as Record<string, unknown>;
  const campaign = ["utm_source", "utm_medium", "utm_campaign"].map((key) => text(touch, key)).filter((part): part is string => part !== null);
  const host = text(touch, "referrer_host");
  const landing = text(touch, "landing_path");
  const clicked = campaign.length === 0 && host === null && CLICK_IDS.some((key) => text(touch, key) !== null);
  const parts: Html[] = [];
  if (campaign.length > 0) parts.push(labelled(campaign.join(" / "), true));
  if (host !== null) parts.push(html`from ${labelled(host, true)}`);
  if (clicked) parts.push(html`an ad click`);
  if (landing !== null) parts.push(html`landed on ${labelled(landing, true)}`);
  return parts.length === 0 ? null : html`${parts.map((part, i) => html`${i === 0 ? "" : ", "}${part}`)}`;
}

/** One or two plain sentences about the first and last touch, or null when there is nothing to say. */
export function cameFromView(attribution: Record<string, unknown>): Html | null {
  const first = touchView(attribution.first);
  const last = touchView(attribution.last);
  if (first === null && last === null) return null;
  const sentences: Html[] = [];
  if (first !== null) sentences.push(html`First visit: ${first}.`);
  if (last !== null) sentences.push(html`Last visit: ${last}.`);
  const days = attribution.daysToNote;
  if (typeof days === "number" && Number.isInteger(days) && days >= 0) {
    sentences.push(html`${days} ${days === 1 ? "day" : "days"} between the first visit and the enquiry.`);
  }
  return html`${sentences.map((sentence, i) => html`${i === 0 ? "" : " "}${sentence}`)}`;
}
