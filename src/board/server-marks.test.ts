// Run 14, B: the marks the board's scripts read. X-Stay and X-Panel ride only on a live post's 204; the form part of a page
// is one [data-panel-body]; the links that open as panels carry data-panel and an id; the corner's Undo is always in place.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeIdOf, devEnv, load, post, seededDb } from "../../tests/helpers/board.ts";
import { timeDb } from "../../tests/helpers/time-seed.ts";
import type { RecordAction } from "../services/proposal-actions.ts";
import { proposeChanges } from "../services/proposals.ts";

const LIVE = { "X-Live": "1" };
const bodyMarks = (html: string) => html.match(/data-panel-body/g)?.length ?? 0;
const ids = (html: string) => [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
const linkTag = (html: string, id: string) => new RegExp(`<a [^>]*id="${id}"[^>]*>`).exec(html)?.[0] ?? "";

test("a live Won with no project answers 204 with X-Stay (the page, with the change) and X-Panel (Start a project); the 303 has neither", async () => {
  const db = await seededDb();
  db.exec("UPDATE settings SET projects = 1");
  const env = devEnv(db);
  const fields = { stage: "won", confirm: "yes", return_to: "/deals/dl_seed01" };
  const live = await post(env, "/deals/dl_seed01/move", fields, { headers: LIVE });
  assert.equal(live.res.status, 204);
  const change = changeIdOf(live.res.headers.get("X-Location") ?? "");
  assert.equal(live.res.headers.get("X-Location"), `/deals/dl_seed01/projects/new?change=${change}`);
  assert.equal(live.res.headers.get("X-Stay"), `/deals/dl_seed01?change=${change}`);
  assert.equal(live.res.headers.get("X-Panel"), "/deals/dl_seed01/projects/new");

  const plain = await seededDb();
  plain.exec("UPDATE settings SET projects = 1");
  const redirect = await post(devEnv(plain), "/deals/dl_seed01/move", fields);
  assert.equal(redirect.res.status, 303);
  assert.match(redirect.location, /^\/deals\/dl_seed01\/projects\/new\?change=chg_[a-z0-9]{12}$/);
  assert.equal(redirect.res.headers.get("X-Stay"), null);
  assert.equal(redirect.res.headers.get("X-Panel"), null);
});

test("a forged return_to never reaches X-Stay: only a checked board path does", async () => {
  const db = await seededDb();
  db.exec("UPDATE settings SET projects = 1");
  const env = devEnv(db);
  const { res } = await post(env, "/deals/dl_seed01/move", { stage: "won", confirm: "yes", return_to: "https://evil.example/x" }, { headers: LIVE });
  assert.match(res.headers.get("X-Stay") ?? "", /^\/deals\/dl_seed01\?change=chg_[a-z0-9]{12}$/);
  const odd = await post(env, "/deals/dl_seed03/move", { stage: "won", confirm: "yes", return_to: "//evil.example" }, { headers: LIVE });
  assert.doesNotMatch(odd.res.headers.get("X-Stay") ?? "", /evil/);
});

test("a move that needs no project has no X-Stay or X-Panel", async () => {
  const env = devEnv(await seededDb());
  const { res } = await post(env, "/deals/dl_seed01/move", { stage: "call_done", return_to: "/pipeline" }, { headers: LIVE });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("X-Stay"), null);
  assert.equal(res.headers.get("X-Panel"), null);
});

test("a project added from a deal or a person stays on that page when live, and the 303 is unchanged", async () => {
  const db = await timeDb(new Date("2026-11-19T18:00:00.000Z"));
  db.exec("UPDATE settings SET projects = 1");
  const env = devEnv(db);
  const deal = await post(env, "/deals/dl_seed07/projects", { name: "Salon site build" }, { headers: LIVE });
  assert.equal(deal.res.status, 204);
  assert.match(deal.res.headers.get("X-Location") ?? "", /^\/projects\/pj_[a-z0-9]+\?change=chg_[a-z0-9]{12}$/);
  assert.match(deal.res.headers.get("X-Stay") ?? "", /^\/deals\/dl_seed07\?change=chg_[a-z0-9]{12}$/);
  assert.equal(deal.res.headers.get("X-Panel"), null);
  const person = await post(env, "/contacts/ct_seed01/projects", { name: "Garage build" }, { headers: LIVE });
  assert.match(person.res.headers.get("X-Stay") ?? "", /^\/contacts\/ct_seed01\?change=chg_[a-z0-9]{12}$/);
  const plain = await post(env, "/deals/dl_seed07/projects", { name: "Second build" });
  assert.equal(plain.res.status, 303);
  assert.match(plain.location, /^\/projects\/pj_[a-z0-9]+\?change=chg_[a-z0-9]{12}$/);
  assert.equal(plain.res.headers.get("X-Stay"), null);
});

test("approving a list that wins one deal answers X-Stay /pending and X-Panel Start a project; a plain approve has neither", async () => {
  const make = async () => {
    const db = await seededDb();
    db.exec("UPDATE settings SET projects = 1");
    const actions: RecordAction[] = [{ action: "update_deal", deal: "dl_seed05", status: "won" }];
    const made = await proposeChanges({ db, now: new Date(), actor: "ai", tool: "propose_changes" }, { actions }, { extraOwnerEmails: [] });
    assert.equal(made.kind, "proposal");
    return { db, id: made.kind === "proposal" ? made.id : "" };
  };
  const live = await make();
  const { res } = await post(devEnv(live.db), `/pending/${live.id}/approve`, {}, { headers: LIVE });
  assert.equal(res.status, 204);
  assert.match(res.headers.get("X-Stay") ?? "", /^\/pending\?change=chg_[a-z0-9]{12}$/);
  assert.equal(res.headers.get("X-Panel"), "/deals/dl_seed05/projects/new");
  const plain = await make();
  const redirect = await post(devEnv(plain.db), `/pending/${plain.id}/approve`, {});
  assert.equal(redirect.res.status, 303);
  assert.equal(redirect.res.headers.get("X-Stay"), null);
});

test("record form pages have one data-panel-body holding the form, and a refused one keeps it", async () => {
  const env = devEnv(await seededDb());
  const page = await load(env, "/leads/new");
  assert.equal(bodyMarks(page.body), 1);
  assert.match(page.body, /<div data-panel-body>[^]*<form class="record-form"[^]*<\/form>[^]*<\/div>/);
  const refused = await post(env, "/leads/new", {}, { cookie: page.cookie, token: page.token });
  assert.equal(refused.res.status, 422);
  assert.equal(bodyMarks(refused.body), 1);
});

test("the Won question, the undo question and the Back to leads question each have one data-panel-body holding their form", async () => {
  const env = devEnv(await seededDb());
  const won = await post(env, "/deals/dl_seed01/move", { stage: "won", return_to: "/pipeline" });
  assert.equal(bodyMarks(won.body), 1);
  assert.match(won.body, /<div data-panel-body><form class="confirm"[^]*<\/form><\/div>/);
  const added = await post(env, "/deals/dl_seed01/tasks", { title: "Send the plan", return_to: "/deals/dl_seed01" });
  const undo = await post(env, `/changes/${changeIdOf(added.location)}/undo`, { return_to: "/deals/dl_seed01" });
  assert.equal(undo.res.status, 200);
  assert.match(undo.body, /<div data-panel-body><form class="confirm"[^]*<\/form><\/div>/);
  assert.equal(bodyMarks(undo.body), 1);
  const back = await post(env, "/deals/dl_seed01/return-to-lead", { return_to: "/deals/dl_seed01" });
  assert.equal(back.res.status, 200);
  assert.match(back.body, /<div data-panel-body><form class="confirm"[^]*<\/form><\/div>/);
  assert.equal(bodyMarks(back.body), 1);
});

test("a refused page keeps the way back inside its one data-panel-body", async () => {
  const env = devEnv(await seededDb());
  const same = await post(env, "/deals/dl_seed01/move", { stage: "won", confirm: "yes", return_to: "/pipeline" });
  const again = await post(env, "/deals/dl_seed01/move", { stage: "won", confirm: "yes", return_to: "/pipeline" }, { cookie: same.cookie, token: same.token });
  assert.equal(again.res.status, 422);
  assert.equal(bodyMarks(again.body), 1);
  assert.match(again.body, /<div data-panel-body>[^]*class="back-link"[^]*<\/div>/);
  const task = await post(env, "/deals/dl_seed01/tasks", { title: "", return_to: "/deals/dl_seed01" });
  assert.equal(task.res.status, 422);
  assert.equal(bodyMarks(task.body), 1);
  assert.match(task.body, /<div data-panel-body>[^]*class="back-link"[^]*<\/div>/);
});

test("the sub-task question is not marked", async () => {
  const db = await seededDb();
  db.exec(
    "UPDATE settings SET projects = 1; " +
      "INSERT INTO projects (id, name, contact_id, status_key) VALUES ('pj_b2', 'Retrofit', 'ct_seed01', 'active'); " +
      "INSERT INTO tasks (id, contact_id, project_id, position, title) VALUES ('tk_par1', 'ct_seed01', 'pj_b2', 1, 'Parent one'); " +
      "INSERT INTO tasks (id, contact_id, project_id, parent_id, position, title) VALUES ('tk_kid1', 'ct_seed01', 'pj_b2', 'tk_par1', 1, 'Kid one')",
  );
  const ask = await post(devEnv(db), "/tasks/tk_par1/complete", { return_to: "/" });
  assert.equal(ask.res.status, 200);
  assert.match(ask.body, /Complete them too/);
  assert.equal(bodyMarks(ask.body), 0);
});

test("Add a deal, Add a lead and Add contact open as panels on the lists, with page-unique ids; Import does not", async () => {
  const env = devEnv(await seededDb());
  for (const path of ["/pipeline", "/leads", "/contacts", "/"]) {
    const { body } = await load(env, path);
    const all = ids(body);
    assert.equal(new Set(all).size, all.length, `${path}: ids are unique`);
    for (const [id, href] of [["add-lead", "/leads/new"], ["add-deal", "/deals/new"], ["add-contact", "/contacts/new"]] as const) {
      const tag = linkTag(body, id);
      if (tag === "") continue;
      assert.match(tag, /data-panel/, `${path} ${id}`);
      assert.ok(tag.includes(`href="${href}?from=`), `${path} ${id}`);
    }
    const importLink = /<a [^>]*href="\/import\?module=[^"]*"[^>]*>Import<\/a>/.exec(body)?.[0] ?? "";
    assert.notEqual(importLink, "", `${path}: has Import`);
    assert.doesNotMatch(importLink, /data-panel/);
  }
  assert.match(linkTag((await load(env, "/leads")).body, "add-lead"), /data-panel/);
  assert.match(linkTag((await load(env, "/contacts")).body, "add-contact"), /data-panel/);
});

test("the person's, deal's, project's and Projects page's links open as panels, each id once on its page", async () => {
  const db = await timeDb(new Date("2026-11-19T18:00:00.000Z"));
  db.exec(
    "UPDATE settings SET projects = 1; " +
      "INSERT INTO projects (id, name, contact_id, status_key, created_at, updated_at) VALUES ('pj_retro', 'Retrofit', 'ct_seed01', 'active', '2026-11-10T00:00:00.000Z', '2026-11-10T00:00:00.000Z')",
  );
  const env = devEnv(db);
  const added = await post(env, "/leads/new", { name: "Kim Example", email: "kim@example.com" });
  const lead = added.location.split("?")[0] ?? "";
  const cases: [string, string[]][] = [
    ["/contacts/ct_seed01", ["edit-contact", "add-deal-of-contact", "start-project-of-contact"]],
    [lead, ["qualify", "edit-contact"]],
    ["/deals/dl_seed07", ["edit-deal", "edit-next-step", "start-project"]],
    ["/projects/pj_retro", ["edit-project"]],
    ["/projects", ["start-project"]],
  ];
  for (const [path, wanted] of cases) {
    const { res, body } = await load(env, path);
    assert.equal(res.status, 200, path);
    const all = ids(body);
    assert.equal(new Set(all).size, all.length, `${path}: ids are unique`);
    for (const id of wanted) assert.match(linkTag(body, id), /data-panel/, `${path} ${id}`);
  }
  assert.match((await load(env, "/projects/pj_retro")).body, /<div class="project-head" data-panel-spot>/);
});

test("the corner's Undo posts in place for every change, marked data-fresh unless the corner has a verb for it", async () => {
  const env = devEnv(await seededDb());
  const added = await post(env, "/leads/new", { name: "Kim Example", email: "kim@example.com" });
  const notice = await load(env, added.location, added.cookie);
  assert.match(notice.body, /<form class="corner-form" method="post" action="\/changes\/chg_[a-z0-9]{12}\/undo" data-live data-fresh>/);
});
