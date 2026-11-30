// Error pages keep the copy's own frame (run 13, F11): a signed-in 404 and a refused form show the business name and the
// tabs and More items that are on, like the page they replace. Nobody who is not signed in learns the name.
import assert from "node:assert/strict";
import { test } from "node:test";
import { countingDb } from "../../tests/helpers/counting-db.ts";
import { devEnv, load, post, seededDb, send } from "../../tests/helpers/board.ts";
import type { SqliteD1 } from "../db/sqlite-d1.ts";
import type { Env } from "../env.ts";

const navOf = (body: string) => /<nav class="app-nav"[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";
const plainNav = (body: string) => navOf(body).replace(/ aria-current="[^"]*"/g, "").replace(/ class="is-current-phone"/g, "");
const titleOf = (body: string) => /<title>([^<]*)<\/title>/.exec(body)?.[1] ?? "";

async function configured(): Promise<{ db: SqliteD1; env: Env }> {
  const db = await seededDb();
  db.exec("UPDATE settings SET business_name = 'Example Plumbing', projects = 1, time_tracking = 1, campaigns = 1, brief = 1");
  return { db, env: devEnv(db) };
}

test("a signed-in 404 has the copy's name and its tabs, for an unknown path and an unknown record", async () => {
  const { env } = await configured();
  const normal = await load(env, "/pipeline");
  assert.match(plainNav(normal.body), /href="\/projects"/);
  for (const path of ["/this-page-does-not-exist", "/deals/dl_nope0000000"]) {
    const { res, body } = await load(env, path);
    assert.equal(res.status, 404, path);
    assert.match(body, /<h1>Page not found<\/h1>/, path);
    assert.match(titleOf(body), /Example Plumbing/, path);
    assert.equal(plainNav(body), plainNav(normal.body), path);
  }
});

test("a 404 for someone who is not signed in does not gain the business name", async () => {
  const { db } = await configured();
  const env: Env = { ...devEnv(db), AUTH_MODE: undefined };
  const res = await send(env, "/this-page-does-not-exist");
  const body = await res.text();
  assert.doesNotMatch(body, /Example Plumbing/);
  assert.doesNotMatch(navOf(body), /href="\/projects"/);
});

test("a 404 with no Access token, or for a missing file, never reads the database", async () => {
  const { db } = await configured();
  const counted = countingDb(db);
  const env: Env = { ...devEnv(db), DB: counted, AUTH_MODE: undefined };
  for (const path of ["/this-page-does-not-exist", "/missing-file.png"]) {
    const res = await send(env, path);
    const body = await res.text();
    assert.equal(res.status, 404, path);
    assert.doesNotMatch(body, /Example Plumbing/, path);
  }
  assert.equal(counted.calls, 0, counted.log.join("; "));
});

test("the Won confirm page keeps the copy's name and its tabs", async () => {
  const { env } = await configured();
  const normal = await load(env, "/pipeline");
  const ask = await post(env, "/deals/dl_seed01/move", { stage: "won", return_to: "/pipeline" });
  assert.equal(ask.res.status, 200);
  assert.match(ask.body, /<form class="confirm"/);
  assert.match(titleOf(ask.body), /Example Plumbing/);
  assert.equal(plainNav(ask.body), plainNav(normal.body));
  assert.match(navOf(ask.body), /href="\/projects"/);
});

test("a refused quick add and a refused record form keep the nav of the page they came from", async () => {
  const { env } = await configured();
  const today = await load(env, "/");
  const quick = await post(env, "/tasks/quick", { title: "", return_to: "/" });
  assert.equal(quick.res.status, 422);
  assert.match(quick.body, /The to-do wasn&#39;t added|The to-do wasn't added/);
  assert.match(titleOf(quick.body), /Example Plumbing/);
  assert.equal(plainNav(quick.body), plainNav(today.body));

  const form = await load(env, "/deals/new");
  const refused = await post(env, "/deals/new", { name: "", email: "lee@example.com", return_to: "/pipeline" });
  assert.equal(refused.res.status, 422);
  assert.equal(plainNav(refused.body), plainNav(form.body));
  assert.match(navOf(refused.body), /href="\/projects"/);
});
