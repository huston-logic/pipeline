// Run 14, C: the lead, contact and deal pages are made of named regions, so a live post can swap just the parts it changed.
// Each region is drawn once, even when empty; a region holding a form the owner may be typing in is kept (data-keep).
import assert from "node:assert/strict";
import { test } from "node:test";
import { devEnv, load, post, seededDb } from "../../tests/helpers/board.ts";
import { type FormContext } from "./forms.ts";
import { moveForm } from "./move.ts";

const FORM: FormContext = { csrf: "t".repeat(43), here: "/" };
const regionNames = (body: string) => [...body.matchAll(/<div data-region="([^"]+)"/g)].map((m) => m[1]);
const mainOf = (body: string) => /<main id="main" tabindex="-1"[^>]*>([\s\S]*)<\/main>/.exec(body)?.[1] ?? "";

/** The region's whole element (its own div, nested divs counted), or "" when the page has none. */
function regionOf(body: string, name: string): string {
  const open = body.indexOf(`<div data-region="${name}"`);
  if (open < 0) return "";
  let depth = 0;
  for (const m of body.slice(open).matchAll(/<div[\s>]|<\/div>/g)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return body.slice(open, open + m.index + m[0].length);
  }
  return "";
}
const kept = (body: string, name: string) => regionOf(body, name).startsWith(`<div data-region="${name}" data-keep>`);
const formOf = (body: string, action: string) => {
  const at = body.indexOf(`action="${action}"`);
  const start = at < 0 ? -1 : body.lastIndexOf("<form", at + 1);
  return start < 0 ? "" : body.slice(start, body.indexOf("</form>", start) + 7);
};

const CONTACT_REGIONS = ["record-head", "lead", "details", "emails", "deals", "projects", "ask", "tasks", "task-add", "log", "timeline"];
const DEAL_REGIONS = ["record-head", "contact", "deal", "projects", "start-project", "next", "ask", "tasks", "task-add", "log", "timeline"];

async function leadId(env: ReturnType<typeof devEnv>): Promise<string> {
  const { location } = await post(env, "/leads/new", { name: "Lee Example", business: "Example Signs", phone: "555-0123", email: "lee@example.com" });
  return /^\/contacts\/(ct_[a-z0-9]+)/.exec(location)?.[1] ?? "";
}

test("a lead's page has each region once, in order; the typed forms are kept and nothing else is", async () => {
  const env = devEnv(await seededDb());
  const id = await leadId(env);
  const { body } = await load(env, `/contacts/${id}`);
  assert.deepEqual(regionNames(mainOf(body)), CONTACT_REGIONS);
  assert.ok(kept(body, "task-add") && kept(body, "log"));
  for (const name of CONTACT_REGIONS.filter((n) => n !== "task-add" && n !== "log")) assert.ok(!kept(body, name), name);
  assert.match(regionOf(body, "task-add"), new RegExp(`action="/contacts/${id}/tasks"`));
  assert.match(regionOf(body, "log"), new RegExp(`action="/contacts/${id}/log"`));
  assert.doesNotMatch(regionOf(body, "tasks"), /Add a task/);
  assert.match(regionOf(body, "lead"), /Lead status: New/);
  assert.match(regionOf(body, "lead"), new RegExp(`action="/contacts/${id}/lead-status"`));
  assert.match(regionOf(body, "details"), /reach-log-form/);
  assert.match(regionOf(body, "record-head"), /<h1>Lee Example<\/h1>/);
  assert.match(regionOf(body, "ask"), /Ask Claude/);
  assert.match(regionOf(body, "timeline"), /Nothing logged yet\./);
  assert.match(mainOf(body), /<section aria-labelledby="tasks-heading">\s*<h2 id="tasks-heading">Open tasks<\/h2>\s*<div data-region="tasks">/);
});

test("a person with no lead status still has the lead, emails, projects and ask regions, empty", async () => {
  const env = devEnv(await seededDb());
  const { body } = await load(env, "/contacts/ct_seed01");
  assert.deepEqual(regionNames(mainOf(body)), CONTACT_REGIONS);
  for (const name of ["lead", "emails", "projects", "ask"]) assert.equal(regionOf(body, name), `<div data-region="${name}"></div>`, name);
});

test("a deal's page has each region once, in order, empty ones included", async () => {
  const env = devEnv(await seededDb());
  const { body } = await load(env, "/deals/dl_seed01");
  assert.deepEqual(regionNames(mainOf(body)), DEAL_REGIONS);
  for (const name of ["projects", "start-project"]) assert.equal(regionOf(body, name), `<div data-region="${name}"></div>`, name);
  assert.ok(kept(body, "task-add") && kept(body, "log"));
  for (const name of DEAL_REGIONS.filter((n) => n !== "task-add" && n !== "log")) assert.ok(!kept(body, name), name);
  assert.match(regionOf(body, "task-add"), /action="\/deals\/dl_seed01\/tasks"/);
  assert.match(regionOf(body, "log"), /action="\/deals\/dl_seed01\/log"/);
  assert.match(regionOf(body, "deal"), /action="\/deals\/dl_seed01\/move"/);
  assert.match(regionOf(body, "record-head"), /<h1>/);
  assert.match(regionOf(body, "next"), /Next step/);
});

test("a won deal with no project offers Start a project in its region; with one, the projects region lists it", async () => {
  const db = await seededDb();
  db.exec("UPDATE settings SET projects = 1");
  const env = devEnv(db);
  await post(env, "/deals/dl_seed01/move", { stage: "won", confirm: "yes", return_to: "/deals/dl_seed01" });
  const offer = (await load(env, "/deals/dl_seed01")).body;
  assert.match(regionOf(offer, "start-project"), /id="start-project"/);
  assert.equal(regionOf(offer, "projects"), '<div data-region="projects"></div>');
  await post(env, "/deals/dl_seed01/projects", { name: "Salon site build" });
  const after = (await load(env, "/deals/dl_seed01")).body;
  assert.match(regionOf(after, "projects"), /Salon site build/);
  assert.equal(regionOf(after, "start-project"), '<div data-region="start-project"></div>');
});

test("the one-tap Log forms, Log it, the status menu, Move to, Archive deal and Back to leads post in place", async () => {
  const env = devEnv(await seededDb());
  const id = await leadId(env);
  const lead = (await load(env, `/contacts/${id}`)).body;
  assert.equal(lead.match(/<form class="reach-log-form"[^>]*data-live>/g)?.length, 3, "call, text and email");
  assert.match(formOf(lead, `/contacts/${id}/log`).slice(0, 120), /data-live/);
  assert.match(regionOf(lead, "log"), /<form class="inline-form"[^>]*data-live novalidate>/);
  assert.match(formOf(lead, `/contacts/${id}/lead-status`), /^<form class="lead-status-form"[^>]*data-live novalidate>/);
  const deal = (await load(env, "/deals/dl_seed01")).body;
  assert.match(formOf(deal, "/deals/dl_seed01/move"), /^<form class="move"[^>]*data-live data-after="move-dl_seed01">/);
  assert.match(formOf(deal, "/deals/dl_seed01/archive"), /^<form class="archive-form"[^>]*data-live>/);
  assert.match(regionOf(deal, "log"), /<form class="inline-form"[^>]*data-live novalidate>/);
  assert.match(formOf(deal, "/deals/dl_seed01/return-to-lead"), /^<form class="return-form"[^>]*data-live>/);
});

test("a deal card's Move to is live, after the card's own summary, which has the id", async () => {
  const env = devEnv(await seededDb());
  const { body } = await load(env, "/pipeline");
  assert.match(formOf(body, "/deals/dl_seed01/move"), /^<form class="move"[^>]*data-live data-after="move-sum-dl_seed01">/);
  assert.match(body, /<summary id="move-sum-dl_seed01">Move to another stage/);
  assert.equal(body.match(/id="move-sum-dl_seed01"/g)?.length, 1);
});

test("a refused drawing of a form is never live, so no id is on the page twice", async () => {
  const env = devEnv(await seededDb());
  const id = await leadId(env);
  const log = await post(env, `/contacts/${id}/log`, { type: "note", summary: "" });
  assert.equal(log.res.status, 422);
  assert.doesNotMatch(formOf(log.body, `/contacts/${id}/log`), /data-live/);
  const status = await post(env, `/contacts/${id}/lead-status`, { lead_status: "new" });
  assert.equal(status.res.status, 422);
  assert.doesNotMatch(formOf(status.body, `/contacts/${id}/lead-status`), /data-live/);
  const stages = [{ key: "lead", label: "Lead", kind: "open" }] as never;
  assert.doesNotMatch(moveForm({ id: "dl_aaaaaaaaaaaa", name: "x", stageKey: "lead" }, stages, FORM, { selected: "lead" }).value, /data-live/);
});
