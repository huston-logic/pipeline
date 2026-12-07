// The By source view of deals (decision 0073): /pipeline?view=source, offered in the switch only once a live deal has
// its own source.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { createTestDb, type SqliteD1 } from "../db/sqlite-d1.ts";
import type { Env } from "../env.ts";
import worker from "../index.ts";
import type { Ctx } from "../services/change.ts";
import { addView, listViews } from "../services/views.ts";
import { DEFAULT_TZ } from "../time.ts";
import { boardRoutes } from "./routes.ts";

const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

async function seededDb(): Promise<SqliteD1> {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(new Date(), DEFAULT_TZ));
  db.exec("UPDATE deals SET source = NULL");
  db.exec("UPDATE contacts SET source = NULL");
  return db;
}

const env = (db: SqliteD1): Env => ({
  ENVIRONMENT: "development",
  AUTH_MODE: "dev",
  DB: db,
  ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
});

async function get(db: SqliteD1, path: string) {
  const res = await worker.fetch(new Request(`http://localhost:4821${path}`), env(db), ctx);
  return { status: res.status, body: await res.text() };
}

const mainOf = (body: string) => /<main id="main" tabindex="-1"[^>]*>([\s\S]*)<\/main>/.exec(body)?.[1] ?? "";
const switchOf = (body: string) => /<ul class="view-switch" aria-label="Show deals as">[\s\S]*?<\/ul>/.exec(body)?.[0] ?? "";
const openIds = (db: SqliteD1) => db.prepare("SELECT id FROM deals WHERE status = 'open' AND archived = 0 ORDER BY id").all<{ id: string }>();

test("the switch has no By source until a live deal has its own source; an archived one does not count", async () => {
  const db = await seededDb();
  const { id } = (await openIds(db)).results[0] ?? { id: "" };
  assert.doesNotMatch(switchOf(mainOf((await get(db, "/pipeline")).body)), /By source/);
  db.exec(`UPDATE deals SET source = 'google / cpc', archived = 1 WHERE id = '${id}'`);
  assert.doesNotMatch(switchOf(mainOf((await get(db, "/pipeline")).body)), /By source/);
  db.exec(`UPDATE deals SET archived = 0 WHERE id = '${id}'`);
  assert.match(switchOf(mainOf((await get(db, "/pipeline")).body)), /<li><a href="\/pipeline\?view=source">By source<\/a><\/li>/);
});

test("the page lists open deals by source A to Z, case-insensitive, with none last", async () => {
  const db = await seededDb();
  const ids = (await openIds(db)).results.map((row) => row.id);
  assert.ok(ids.length >= 3);
  db.exec(`UPDATE deals SET source = 'google / cpc' WHERE id = '${ids[0]}'`);
  db.exec(`UPDATE deals SET source = 'bing / organic' WHERE id = '${ids[1]}'`);
  db.exec(`UPDATE deals SET source = 'Facebook or Instagram' WHERE id = '${ids[2]}'`);
  const { status, body } = await get(db, "/pipeline?view=source");
  assert.equal(status, 200);
  assert.equal(body.match(/<h1[\s>]/g)?.length, 1);
  assert.match(body, /<title>Deals by source/);
  const main = mainOf(body);
  assert.match(switchOf(main), /<a href="\/pipeline\?view=source" aria-current="page">By source<\/a>/);
  const at = (text: string) => main.indexOf(text);
  assert.ok(at("bing / organic") > 0);
  assert.ok(at("bing / organic") < at("Facebook or Instagram"));
  assert.ok(at("Facebook or Instagram") < at("google / cpc"));
  const rows = main.split("<tr").slice(1);
  const lastWithSource = Math.max(...["bing", "Facebook", "google"].map((text) => rows.findIndex((row) => row.includes(text))));
  assert.ok(rows.slice(lastWithSource + 1).every((row) => !/google|bing|Facebook/.test(row)));
  assert.match(main, /From outside/);
});

test("with open deals but no sourced deal the page lists them, by source A to Z, and the switch still shows the current item", async () => {
  const db = await seededDb();
  const { status, body } = await get(db, "/pipeline?view=source");
  assert.equal(status, 200);
  const main = mainOf(body);
  assert.match(switchOf(main), /<a href="\/pipeline\?view=source" aria-current="page">By source<\/a>/);
  assert.match(main, /by source, A to Z/);
  const ids = (await openIds(db)).results.map((row) => row.id);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.match(main, new RegExp(`/deals/${id}"`));
  assert.doesNotMatch(switchOf(mainOf((await get(db, "/pipeline")).body)), /By source/);
});

test("a deal with no source of its own is placed by its person's source", async () => {
  const db = await seededDb();
  const [a, b, c] = (await openIds(db)).results.map((row) => row.id);
  db.exec(`UPDATE deals SET source = 'zeta' WHERE id = '${a}'`);
  db.exec(`UPDATE contacts SET source = 'alpha' WHERE id = (SELECT contact_id FROM deals WHERE id = '${b}')`);
  db.exec(`UPDATE deals SET source = 'mid' WHERE id = '${c}'`);
  const main = mainOf((await get(db, "/pipeline?view=source")).body);
  const at = (id: string | undefined) => main.indexOf(`/deals/${id}"`);
  assert.ok(at(b) > 0 && at(b) < at(c) && at(c) < at(a));
});

test("ties on source are newest first, and sort=source-desc keeps deals with no source last", async () => {
  const db = await seededDb();
  const [a, b, c] = (await openIds(db)).results.map((row) => row.id);
  db.exec(`UPDATE deals SET source = 'same', created_at = '2026-01-01T00:00:00.000Z' WHERE id = '${a}'`);
  db.exec(`UPDATE deals SET source = 'same', created_at = '2026-02-01T00:00:00.000Z' WHERE id = '${b}'`);
  db.exec(`UPDATE deals SET source = 'Zed' WHERE id = '${c}'`);
  const at = (main: string, id: string | undefined) => main.indexOf(`/deals/${id}"`);
  const asc = mainOf((await get(db, "/pipeline?view=source")).body);
  assert.ok(at(asc, b) > 0 && at(asc, b) < at(asc, a) && at(asc, a) < at(asc, c));
  const desc = mainOf((await get(db, "/pipeline?view=source&sort=source-desc")).body);
  assert.match(desc, /by source, Z to A/);
  assert.ok(at(desc, c) > 0 && at(desc, c) < at(desc, b) && at(desc, b) < at(desc, a));
  const unsourced = (await openIds(db)).results.map((row) => row.id).filter((id) => ![a, b, c].includes(id));
  for (const id of unsourced) assert.ok(at(desc, id) > at(desc, a), "no source comes last");
});

test("add_view with sort source stores it", async () => {
  const db = await seededDb();
  const change: Ctx = { db, now: new Date(), actor: "owner", tool: "add_view" };
  await addView(change, { name: "By source saved", module: "deals", sort: "source" });
  const saved = (await listViews(db, { module: "deals" })).find((view) => view.name === "By source saved");
  assert.equal(saved?.sort, "source");
});

test("/pipeline?view=source is a board route", () => {
  assert.ok(boardRoutes.includes("/pipeline?view=source"));
});

test("list_views lists By source only while a live deal has its own source", async () => {
  const db = await seededDb();
  const names = async () => (await listViews(db, { module: "deals" })).map((view) => view.name);
  assert.deepEqual(await names(), ["Board", "List"]);
  const { id } = (await openIds(db)).results[0] ?? { id: "" };
  db.exec(`UPDATE deals SET source = 'google / cpc' WHERE id = '${id}'`);
  assert.deepEqual(await names(), ["Board", "List", "By source"]);
});

test("in Cards layout the By source page shows each card's source, labelled as outside text; the plain list does not", async () => {
  const db = await seededDb();
  const { id } = (await openIds(db)).results[0] ?? { id: "" };
  db.exec(`UPDATE deals SET source = 'google / cpc', untrusted_fields = '["source"]' WHERE id = '${id}'`);
  const cards = mainOf((await get(db, "/pipeline?view=source&layout=cards")).body);
  assert.match(cards, /<dt>Source<\/dt><dd><span class="outside">From outside<\/span> <span class="outside-value">google \/ cpc<\/span><\/dd>/);
  assert.doesNotMatch(mainOf((await get(db, "/pipeline?view=list&layout=cards")).body), /<dt>Source<\/dt>/);
});
