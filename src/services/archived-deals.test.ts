import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { createTestDb, type SqliteD1 } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import { ARCHIVED_DEALS_LIMIT, listArchivedDeals } from "./archived-deals.ts";

async function setup(): Promise<SqliteD1> {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(new Date("2026-11-19T18:00:00.000Z"), DEFAULT_TZ));
  return db;
}

test("listArchivedDeals lists archived deals newest first and leaves live ones out", async () => {
  const db = await setup();
  const stamp = (id: string, at: string) => db.prepare("UPDATE deals SET archived = 1, updated_at = ? WHERE id = ?").bind(at, id).run();
  await stamp("dl_seed01", "2026-11-10T10:00:00.000Z");
  await stamp("dl_seed02", "2026-11-12T10:00:00.000Z");
  await stamp("dl_seed03", "2026-11-11T10:00:00.000Z");
  await db.prepare("UPDATE deals SET archived = 0 WHERE id = 'dl_seed04'").run();
  const { items, total } = await listArchivedDeals(db);
  assert.deepEqual(items.map((item) => item.id), ["dl_seed02", "dl_seed03", "dl_seed01"]);
  assert.equal(total, 3);
});

test("listArchivedDeals cuts the list at the limit and still counts them all", async () => {
  const db = await setup();
  const columns = (await db.prepare("PRAGMA table_info(deals)").all<{ name: string }>()).results.map((c) => c.name);
  const select = columns.map((name) => (name === "id" ? "'dl_bulk' || n" : name === "archived" ? "1" : name)).join(", ");
  await db
    .prepare(
      `INSERT INTO deals (${columns.join(", ")}) WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < ?)
       SELECT ${select} FROM seq, (SELECT * FROM deals WHERE id = 'dl_seed01')`,
    )
    .bind(ARCHIVED_DEALS_LIMIT + 5)
    .run();
  const { items, total } = await listArchivedDeals(db);
  assert.equal(items.length, ARCHIVED_DEALS_LIMIT);
  assert.equal(total, ARCHIVED_DEALS_LIMIT + 5);
});

test("listArchivedDeals marks an outside person's name and an outside title", async () => {
  const db = await setup();
  await db.prepare("UPDATE deals SET archived = 1 WHERE id = 'dl_seed01'").run();
  await db.prepare("UPDATE contacts SET untrusted_fields = '[\"name\"]' WHERE id = 'ct_seed01'").run();
  const [item] = (await listArchivedDeals(db)).items;
  assert.deepEqual(item?.untrusted_fields, ["contactName"]);
  await db.prepare("UPDATE deals SET untrusted_fields = '[\"title\"]' WHERE id = 'dl_seed01'").run();
  assert.deepEqual((await listArchivedDeals(db)).items[0]?.untrusted_fields, ["title", "contactName"]);
});
