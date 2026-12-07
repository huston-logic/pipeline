import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { Ctx } from "./change.ts";
import type { RecordAction } from "./proposal-actions.ts";
import { proposeChanges } from "./proposals.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const HIDDEN = String.fromCodePoint(0x200b);

const DRAFT =
  "INSERT INTO campaigns (id, name, audience, first_name_fallback, suggested_send_at) VALUES ('cp_draft', 'Open house', '{\"kind\":\"status\",\"status\":\"partner\"}', 'there', '2026-12-01T17:00:00.000Z'); " +
  "INSERT INTO campaign_steps (id, campaign_id, position, subject, body, button_label, button_url) VALUES ('cs_draft', 'cp_draft', 1, 'Come by', 'Hi there,\nCome by on Friday.\nBring a friend.', 'RSVP', 'https://example.com/rsvp')";
const VIEW = "INSERT INTO views (id, name, module, filters, sort, layout, columns, position) VALUES ('vw_one', 'Partners', 'people', '{\"person_status\":\"partner\"}', 'name-asc', 'cards', '[\"name\"]', 1)";

async function setup() {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec(`UPDATE settings SET ai_approval = 'board', campaigns = 1; ${VIEW}; ${DRAFT}`);
  const ctx: Ctx = { db, now: NOW, actor: "ai", tool: "propose_changes" };
  return async (action: Record<string, unknown>): Promise<string> => {
    const answer = await proposeChanges(ctx, { actions: [action as RecordAction] }, { extraOwnerEmails: [] });
    assert.equal(answer.kind, "proposal", JSON.stringify(answer));
    if (answer.kind !== "proposal") return assert.fail();
    return answer.text.split("\n").filter((line) => !line.startsWith("Proposal ") && !line.startsWith("Show this list") && line !== "").join("\n");
  };
}

const ADD = { action: "add_campaign_draft", name: "Open house", subject: "Come by", body: "See you there." };

test("an added draft to a status reads the status's label", async () => {
  const propose = await setup();
  assert.equal(
    await propose({ ...ADD, recipients: { kind: "status", status: "partner" } }),
    'Add\n- Campaign draft "Open house": to people with person status Partner; subject "Come by"; first-name fallback "there"; body See you there.',
  );
});

test("an added draft to a view names it quoted, with a button, fallback and send time", async () => {
  const propose = await setup();
  assert.equal(
    await propose({ ...ADD, recipients: { kind: "view", view: "vw_one" }, buttonLabel: "RSVP", buttonUrl: "https://example.com/rsvp", firstNameFallback: "friend", suggestedSendAt: "2026-12-01T09:00" }),
    'Add\n- Campaign draft "Open house": to view "Partners" (vw_one); subject "Come by"; button "RSVP" linking to "https://example.com/rsvp"; first-name fallback "friend"; suggested send Tue Dec 1, 9:00 AM; body See you there.',
  );
});

test("an added draft to people names every person with their id (an outside name as its id only), and the body keeps its line breaks", async () => {
  const propose = await setup();
  const text = await propose({ ...ADD, body: "Hi,\n\nSee you.", recipients: { kind: "people", people: ["ct_seed01", "ct_seed02"] } });
  assert.ok(text.includes('to 2 people: "Pat Example" (ct_seed01), contact ct_seed02;'), text);
  assert.ok(text.endsWith("body Hi,\n  | \n  | See you."), text);
});

test("a quote and a hidden character in the subject and body are quoted and named", async () => {
  const propose = await setup();
  const text = await propose({ ...ADD, subject: `Say "hi"${HIDDEN}`, body: `Zero${HIDDEN}width`, recipients: { kind: "status", status: "partner" } });
  assert.ok(text.includes('subject "Say \\"hi\\"[U+200B]"'), text);
  assert.ok(text.includes("body Zero[U+200B]width"), text);
});

test("an update of the subject alone shows only the subject", async () => {
  const propose = await setup();
  assert.equal(await propose({ action: "update_campaign_draft", id: "cp_draft", subject: "Drop in" }), 'Update\n- Campaign draft "Open house": subject "Come by" -> "Drop in"');
});

test("a changed body shows as the lines that change", async () => {
  const propose = await setup();
  assert.equal(
    await propose({ action: "update_campaign_draft", id: "cp_draft", body: "Hi there,\nCome by on Saturday.\nBring a friend." }),
    'Update\n- Campaign draft "Open house": body changed (lines below)\n  - line 2, removes: Come by on Friday.\n  - line 2, adds: Come by on Saturday.',
  );
});

test("a cleared button and send time, and a new audience, show from and to", async () => {
  const propose = await setup();
  const text = await propose({ action: "update_campaign_draft", id: "cp_draft", buttonLabel: null, buttonUrl: null, suggestedSendAt: null, recipients: { kind: "view", view: "vw_one" } });
  assert.equal(
    text,
    'Update\n- Campaign draft "Open house": to people with person status Partner -> view "Partners" (vw_one); button "RSVP" linking to "https://example.com/rsvp" -> none; suggested send Tue Dec 1, 9:00 AM -> none',
  );
});
