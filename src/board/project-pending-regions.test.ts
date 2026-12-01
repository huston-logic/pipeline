// Run 14, D: the project and pending pages are made of named regions; the typed forms are kept; their actions post in place.
import assert from "node:assert/strict";
import { test } from "node:test";
import { devEnv, load, seededDb } from "../../tests/helpers/board.ts";
import { timeDb } from "../../tests/helpers/time-seed.ts";
import type { RecordAction } from "../services/proposal-actions.ts";
import { proposeChanges } from "../services/proposals.ts";
import { statusForm } from "./pages/project.ts";

const regionNames = (body: string) => [...body.matchAll(/<div data-region="([^"]+)"/g)].map((m) => m[1]).filter((n) => n !== "corner" && n !== "main");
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
const formOf = (body: string, action: string) => {
  const at = body.indexOf(`action="${action}"`);
  const start = at < 0 ? -1 : body.lastIndexOf("<form", at + 1);
  return start < 0 ? "" : body.slice(start, body.indexOf("</form>", start) + 7);
};

async function projectBody(): Promise<string> {
  const db = await timeDb(new Date("2026-11-19T18:00:00.000Z"));
  db.exec("UPDATE settings SET projects = 1");
  db.exec(`INSERT INTO projects (id, name, contact_id, status_key, created_at, updated_at) VALUES ('pj_retro', 'Retrofit', 'ct_seed01', 'active', '2026-11-10T00:00:00.000Z', '2026-11-10T00:00:00.000Z')`);
  return (await load(devEnv(db), "/projects/pj_retro")).body;
}

test("the project page has each region once, in order; the Add task line and the Log form are kept", async () => {
  const body = await projectBody();
  const names = regionNames(body);
  assert.deepEqual(names, ["record-head", "project-facts", "task-add", "project-tasks", "project-done", "log", "timeline"]);
  assert.match(regionOf(body, "task-add"), /^<div data-region="task-add" data-keep>[^]*action="\/projects\/pj_retro\/tasks"/);
  assert.match(regionOf(body, "log"), /^<div data-region="log" data-keep>[^]*action="\/projects\/pj_retro\/log"/);
  assert.doesNotMatch(regionOf(body, "project-tasks"), /Add task/);
  assert.match(regionOf(body, "record-head"), /<h1>Retrofit<\/h1>[^]*id="edit-project"/);
  assert.match(regionOf(body, "timeline"), /Nothing logged yet\./);
  assert.match(body, /<section aria-labelledby="timeline-heading">\s*<h2 id="timeline-heading">Notes<\/h2>\s*<div data-region="log"/);
});

test("Save status, Archive and Log it post in place; the refused status drawing does not", async () => {
  const body = await projectBody();
  for (const action of ["status", "archive", "log"]) assert.match(formOf(body, `/projects/pj_retro/${action}`), /^<form [^>]*data-live/, action);
  const refused = statusForm("pj_retro", [{ key: "active", label: "Active" }], { csrf: "t".repeat(43), here: "/" }, "active", false).value;
  assert.doesNotMatch(refused, /data-live/);
});

test("the pending page has the pending and approval regions; Approve, Discard and Save post in place", async () => {
  const db = await seededDb();
  const empty = (await load(devEnv(db), "/pending")).body;
  assert.deepEqual(regionNames(empty), ["pending", "approval"]);
  assert.match(regionOf(empty, "pending"), /Nothing is waiting for you\./);
  assert.match(regionOf(empty, "approval"), /^<div data-region="approval" data-keep>/);
  const actions: RecordAction[] = [{ action: "add_task", contact: "Pat", title: "Send Pat the booking page examples" }];
  const made = await proposeChanges({ db, now: new Date(), actor: "ai", tool: "propose_changes" }, { actions }, { extraOwnerEmails: [] });
  assert.equal(made.kind, "proposal");
  const id = made.kind === "proposal" ? made.id : "";
  const body = (await load(devEnv(db), "/pending")).body;
  assert.match(regionOf(body, "pending"), new RegExp(`action="/pending/${id}/approve"`));
  assert.doesNotMatch(regionOf(body, "approval"), /approve"/);
  for (const action of [`/pending/${id}/approve`, `/pending/${id}/discard`, "/pending/approval"]) assert.match(formOf(body, action), /^<form [^>]*data-live/, action);
});
