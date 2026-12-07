// POST /intake: a website contact form's server posts a new enquiry here (decision 0012). Everything in the body is
// outside text, so it is validated, stored in fields marked untrusted, and never read as instructions.
import type { ActivityRow, ContactRow, DealRow } from "../db/db.ts";
import { findContactByEmail } from "../db/queries.ts";
import type { Env } from "../env.ts";
import { newId } from "../ids.ts";
import { commitChange, type Ctx, isDuplicateEmailFailure, isIntakeKeyFailure, oneLine, type RowChange, StaleWriteError } from "../services/change.ts";
import { dealLabel, isTrusted } from "../services/labels.ts";
import { qualifyIfLead } from "../services/lead-change.ts";
import { firstStageOfKind } from "../services/lookup.ts";
import { CONTACT, newPersonColumns } from "../services/person-move.ts";
import { cleanAttribution, INVISIBLE, type IntakeAttribution } from "./intake-attribution.ts";
import { MAX_BODY_BYTES, readCappedBody, secretMatches } from "./limits.ts";

export { MAX_BODY_BYTES };
export const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
export const DEFAULT_SOURCE = "website form";

class Reject extends Error {
  status: number;
  headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

function json(status: number, body: { ok: true } | { ok: false; error: string }, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

const logEvent = (event: string) => console.log(JSON.stringify({ event }));

type Fields = Record<string, unknown>;

export function parseBody(contentType: string, text: string): Fields {
  const type = contentType.split(";")[0]?.trim().toLowerCase();
  if (type === "application/x-www-form-urlencoded") {
    // A null-prototype object, so a field named "__proto__" or "constructor" is just a field.
    const fields: Fields = Object.create(null);
    for (const [key, value] of new URLSearchParams(text)) if (!Object.hasOwn(fields, key)) fields[key] = value;
    return fields;
  }
  if (type === "application/json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Reject(400, "The body isn't valid JSON. Send an object like {\"name\": \"...\", \"email\": \"...\", \"message\": \"...\"}.");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Reject(400, "The body must be a JSON object with name, email and message.");
    }
    return parsed as Fields;
  }
  throw new Reject(415, "Send the form as JSON (application/json) or as a form (application/x-www-form-urlencoded).");
}

const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9 +().-]+$/;

function text(fields: Fields, key: string): string | null {
  const value = Object.hasOwn(fields, key) ? fields[key] : undefined;
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Reject(400, `"${key}" must be text.`);
  return value;
}

/** A single-line value: control characters and line breaks become spaces, runs of spaces collapse. */
function line(fields: Fields, key: string, max: number, required: boolean): string | null {
  const raw = text(fields, key);
  const value = raw === null ? "" : oneLine(raw.replace(/[\r\n\t]/g, " ").replace(CONTROL, ""));
  if (value === "") {
    if (required) throw new Reject(400, `"${key}" is required.`);
    return null;
  }
  if (value.length > max) throw new Reject(400, `"${key}" is too long. Use at most ${max} characters.`);
  return value;
}

export interface Enquiry {
  name: string;
  email: string;
  phone: string | null;
  business: string | null;
  source: string;
  /** The source as posted, null when none was; it goes on the deal only with an attribution or a kind (run 17). */
  postedSource: string | null;
  /** The cleaned ad attribution, null when none was sent or nothing usable was left. */
  attribution: IntakeAttribution | null;
  message: string;
  /** The site's payment id, when it sends one: the same key never makes a second record (run 17). */
  key: string | null;
  /** Which website record this is; null when the site sent no kind (today's plain inquiry). */
  kind: IntakeKind | null;
  value: number | null;
  /** More text from the site, stored after the message as outside text. */
  details: string | null;
}

export type IntakeKind = "inquiry" | "quote" | "gift_card_sale" | "booking";

/** The fixed words each kind puts in the deal title (after the name) and the activity summary. */
const KINDS: Record<IntakeKind, { title: string; summary: string }> = {
  inquiry: { title: "inquiry", summary: "Form submission" },
  quote: { title: "quote request", summary: "Quote request" },
  gift_card_sale: { title: "gift card sale", summary: "Gift card sale" },
  booking: { title: "booking", summary: "Booking" },
};

function readKind(fields: Fields): IntakeKind | null {
  const value = Object.hasOwn(fields, "kind") ? fields.kind : undefined;
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  if (typeof value === "string" && Object.hasOwn(KINDS, value)) return value as IntakeKind;
  throw new Reject(400, '"kind" must be one of inquiry, quote, gift_card_sale or booking.');
}

const VALUE_TEXT = /^\d+(\.\d{1,2})?$/;
const MAX_VALUE = 100_000_000;

function readValue(fields: Fields): number | null {
  const raw = Object.hasOwn(fields, "value") ? fields.value : undefined;
  if (raw === undefined || raw === null) return null;
  const bad = new Reject(400, '"value" must be a number from 0 to 100,000,000 with at most 2 decimals, like 125.50.');
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    if (!VALUE_TEXT.test(trimmed)) throw bad;
    return readValueNumber(Number(trimmed), bad);
  }
  if (typeof raw !== "number") throw bad;
  return readValueNumber(raw, bad);
}

function readValueNumber(value: number, bad: Reject): number {
  if (!Number.isFinite(value) || value < 0 || value > MAX_VALUE) throw bad;
  // A sum like 0.1 + 0.2 is off by float noise only; anything further from a whole cent is more than 2 decimals.
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(value - rounded) >= 1e-6) throw bad;
  return rounded + 0; // + 0 turns -0 into 0
}

function readDetails(fields: Fields): string | null {
  const raw = text(fields, "details");
  const details = (raw ?? "").replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
  if (details === "") return null;
  if (details.length > 5000) throw new Reject(400, '"details" is too long. Use at most 5,000 characters.');
  return details;
}

const KEY_SHAPE = /^[A-Za-z0-9._:~-]{1,200}$/;

function readKey(fields: Fields): string | null {
  const raw = text(fields, "key");
  if (raw === null) return null;
  const key = raw.trim();
  if (!KEY_SHAPE.test(key)) {
    throw new Reject(400, '"key" must be 1 to 200 characters: letters, digits and . _ : ~ - only. Send the payment id as it is, or leave "key" out.');
  }
  return key;
}

/**
 * SHA-256 hex of the key bound to the email (any case): only this is stored, never the key. A site that reuses a key
 * for a different visitor still makes a record. Unsalted by choice: payment ids are high-entropy (decision 0072).
 */
export async function keyHash(key: string, email: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${key}\n${email.toLowerCase()}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function validateEnquiry(fields: Fields): Enquiry {
  const name = line(fields, "name", 100, true) as string;
  const email = line(fields, "email", 254, true) as string;
  if (!EMAIL.test(email)) throw new Reject(400, '"email" doesn\'t look like an email address. Use one like name@example.com.');
  const phone = line(fields, "phone", 40, false);
  if (phone !== null && !PHONE.test(phone)) {
    throw new Reject(400, '"phone" may only hold digits, spaces and the characters + ( ) . - Remove anything else.');
  }
  const business = line(fields, "business", 120, false);
  // The source is shown beside the owner's own words, so bidi and zero-width characters go too.
  const postedSource = line({ ...fields, source: text(fields, "source")?.replace(/[\r\n\t]/g, " ").replace(INVISIBLE, "") }, "source", 60, false);
  const source = postedSource ?? DEFAULT_SOURCE;
  const rawMessage = text(fields, "message") ?? "";
  const message = rawMessage.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
  if (message === "") throw new Reject(400, '"message" is required.');
  if (message.length > 5000) throw new Reject(400, '"message" is too long. Use at most 5,000 characters.');
  const attribution = cleanAttribution(Object.hasOwn(fields, "attribution") ? fields.attribution : undefined);
  const kind = readKind(fields);
  const value = readValue(fields);
  const details = readDetails(fields);
  return { name, email, phone, business, source, postedSource, attribution, message, key: readKey(fields), kind, value, details };
}

const kindData = (enquiry: Enquiry): string | null => (enquiry.kind === null ? null : JSON.stringify({ kind: enquiry.kind }));

/** What the activity stores: the message, then the details after one blank line. */
const storedText = (enquiry: Enquiry): string => (enquiry.details === null ? enquiry.message : `${enquiry.message}\n\n${enquiry.details}`);

async function isRepeat(env: Env, contactId: string, enquiry: Enquiry, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - DEDUPE_WINDOW_MS).toISOString();
  // The whole record repeats: text, kind and value, so two gift card sales of 50 and 100 stay two records.
  const found = await env.DB.prepare(
    `SELECT a.id FROM activities a JOIN deals d ON d.id = a.deal_id
     WHERE a.contact_id = ? AND a.type = 'form' AND a.untrusted_text = ? AND a.data IS ? AND d.value IS ? AND a.created_at >= ? LIMIT 1`,
  )
    .bind(contactId, storedText(enquiry), kindData(enquiry), enquiry.value, since)
    .first<{ id: string }>();
  return found !== null;
}

/** Returns "created", or "repeat" when the same email sent the same message in the last ten minutes. */
async function store(env: Env, enquiry: Enquiry, now: Date): Promise<"created" | "repeat"> {
  const db = env.DB;
  const stage = await firstStageOfKind(db, "open");
  if (!stage) {
    logEvent("intake_no_open_stage");
    throw new Reject(503, "The pipeline isn't ready for new enquiries yet. Try again later.");
  }
  // With a key the key decides: a repeat is a key already stored, and the ten-minute message rule is skipped.
  const hash = enquiry.key === null ? null : await keyHash(enquiry.key, enquiry.email);
  if (hash !== null && (await db.prepare("SELECT 1 AS found FROM intake_keys WHERE key_hash = ?").bind(hash).first()) !== null) {
    logEvent("intake_key_repeat");
    return "repeat";
  }
  const existing = await findContactByEmail(db, enquiry.email);
  if (hash === null && existing && (await isRepeat(env, existing.id, enquiry, now))) return "repeat";

  const stamp = now.toISOString();
  const changes: RowChange[] = [];
  let contact: ContactRow;
  if (existing) {
    contact = existing;
  } else {
    const written = (["name", "email", "phone", "business", "source"] as const).filter((key) => enquiry[key] !== null);
    contact = {
      id: newId("ct"),
      name: enquiry.name,
      email: enquiry.email,
      phone: enquiry.phone,
      business: enquiry.business,
      source: enquiry.source,
      notes: null,
      fields: "{}",
      untrusted_fields: JSON.stringify(written),
      archived: 0,
      version: 1,
      created_at: stamp,
      updated_at: stamp,
      ...newPersonColumns({ status: CONTACT, sub: null }, now),
    };
    changes.push({ table: "contacts", id: contact.id, before: null, after: contact });
  }

  // A trusted existing name is the owner's word; anything built from the submitted name came from outside.
  const nameIsOutside = existing === null || !isTrusted(existing, "name");
  // A source alone is what older senders post and writes what it always did; with an attribution or a kind it is the
  // deal's own (run 17).
  const dealSource = enquiry.attribution !== null || enquiry.kind !== null ? enquiry.postedSource : null;
  const words = KINDS[enquiry.kind ?? "inquiry"];
  const deal: DealRow = {
    id: newId("dl"),
    contact_id: contact.id,
    title: `${nameIsOutside ? enquiry.name : contact.name} ${words.title}`,
    stage_key: stage.key,
    value: enquiry.value,
    next_step: null,
    next_at: null,
    status: "open",
    fields: "{}",
    stage_entered_at: stamp,
    last_activity_at: stamp,
    untrusted_fields: JSON.stringify([
      ...(nameIsOutside ? ["title"] : []),
      ...(dealSource === null ? [] : ["source"]),
      ...(enquiry.attribution === null ? [] : ["attribution"]),
    ]),
    source: dealSource,
    attribution: enquiry.attribution === null ? null : JSON.stringify(enquiry.attribution),
    archived: 0,
    version: 1,
    created_at: stamp,
    updated_at: stamp,
  };
  changes.push({ table: "deals", id: deal.id, before: null, after: deal });
  const activity: ActivityRow = {
    id: newId("ac"),
    deal_id: deal.id,
    contact_id: contact.id,
    type: "form",
    summary: words.summary,
    untrusted_text: storedText(enquiry),
    data: kindData(enquiry),
    occurred_at: stamp,
    actor: "system",
    version: 1,
    created_at: stamp,
  };
  changes.push({ table: "activities", id: activity.id, before: null, after: activity });
  // A lead who sends the form now has a deal, so they are Qualified in the same change. The system does this; the
  // form's text never decides it (decision 0022).
  const qualified = existing === null ? null : qualifyIfLead(existing, now);
  if (qualified !== null) changes.push(qualified);

  const ctx: Ctx = { db, now, actor: "system", tool: "intake" };
  const who = existing === null ? "new lead" : qualified !== null ? "new deal for an existing lead, now Qualified" : "new deal for an existing contact";
  const summary = `${words.summary}: ${who}, ${dealLabel(deal, contact)} in ${stage.label}`;
  // The key row is in the same batch: a post that stored this key first fails the whole change. It has no audit row
  // and undo never touches it, so an undone record's key stays used.
  const extra =
    hash === null ? [] : [db.prepare("INSERT INTO intake_keys (key_hash, deal_id, received_at) VALUES (?, ?, ?)").bind(hash, deal.id, stamp)];
  try {
    await commitChange(ctx, { target: { table: "deals", id: deal.id }, summary, changes, extra });
  } catch (error) {
    if (isIntakeKeyFailure(error)) {
      logEvent("intake_key_repeat");
      return "repeat";
    }
    throw error;
  }
  return "created";
}

async function handle(request: Request, env: Env, now: Date): Promise<Response> {
  if (request.method !== "POST") throw new Reject(405, "Send the enquiry with POST.", { Allow: "POST" });
  const body = await readCappedBody(request);
  if (body === null) throw new Reject(413, "That request is too large. Send at most 16 KB.");

  if (env.INTAKE_RATE_LIMIT) {
    const key = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const { success } = await env.INTAKE_RATE_LIMIT.limit({ key });
    if (!success) throw new Reject(429, "Too many requests. Wait a minute and try again.", { "Retry-After": "60" });
  } else {
    logEvent("intake_rate_limit_missing");
  }

  if (!env.INTAKE_SECRET) throw new Reject(503, "Intake isn't set up yet.");
  const given = request.headers.get("X-Intake-Secret");
  if (given === null || !(await secretMatches(given, env.INTAKE_SECRET))) {
    throw new Reject(401, "The intake secret is missing or wrong.");
  }

  const enquiry = validateEnquiry(parseBody(request.headers.get("Content-Type") ?? "", body));
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await store(env, enquiry, now);
      return result === "created" ? json(201, { ok: true }) : json(200, { ok: true });
    } catch (error) {
      // Two enquiries from a new email at once: the second finds the first's contact on the retry. A lead whose row
      // changed between the read and the write is read again too.
      if (attempt === 0 && (isDuplicateEmailFailure(error) || error instanceof StaleWriteError)) continue;
      throw error;
    }
  }
}

export async function handleIntake(request: Request, env: Env, now: Date): Promise<Response> {
  try {
    return await handle(request, env, now);
  } catch (error) {
    if (error instanceof Reject) return json(error.status, { ok: false, error: error.message }, error.headers);
    logEvent("intake_failed");
    return json(500, { ok: false, error: "Something went wrong on our side. Try again in a moment." });
  }
}
