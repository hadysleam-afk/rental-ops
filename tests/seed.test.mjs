/**
 * The demo seed has to survive being run again.
 *
 * The free host sleeps and its disk does not always come back whole, so the
 * app now runs the seed on every boot. These tests pin the two properties that
 * make that safe: a run fills an empty database, and a second run never
 * overwrites a row that is already there while still filling in what is
 * missing.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createLocalD1 } from "../scripts/local-db.mjs";
import { seedDemoData, idempotentSeedSql } from "../scripts/seed.mjs";

const SCHEMA = new URL("../migrations/0001_init.sql", import.meta.url).pathname;
const SEED = new URL("../migrations/0002_seed.sql", import.meta.url).pathname;

function emptyDatabase() {
  const db = createLocalD1({ apply: false });
  db.exec(readFileSync(SCHEMA, "utf8"));
  return db;
}

test("the seed fills an empty database completely", async () => {
  const db = emptyDatabase();
  const { counts, empty } = await seedDemoData(db, SEED);
  assert.deepEqual(empty, [], "no core table is left empty");
  assert.equal(counts.users, 5, "owner, manager, accountant, viewer and the demo viewer");
  assert.equal(counts.units, 12);
  assert.equal(counts.tenants, 8);
  assert.equal(counts.contracts, 7);
  assert.equal(counts.payments, 76);
});

test("running the seed again keeps existing rows and fills the missing ones", async () => {
  const db = emptyDatabase();
  await seedDemoData(db, SEED);

  // What a person doing the demo does, and what a half-finished seed leaves.
  db.exec("UPDATE users SET password_hash = 'kept-as-is' WHERE email = 'owner@demo.local'");
  db.exec("DELETE FROM users WHERE email = 'manager@demo.local'");
  db.exec("DELETE FROM tenants WHERE id = 'ten-8'");

  const { counts, empty } = await seedDemoData(db, SEED);
  assert.deepEqual(empty, []);
  assert.equal(counts.users, 5, "the missing account came back");
  assert.equal(counts.tenants, 8, "the missing tenant came back");

  const owner = await db.prepare("SELECT password_hash FROM users WHERE email = 'owner@demo.local'").first();
  assert.equal(owner.password_hash, "kept-as-is", "an existing password hash is never overwritten");

  const manager = await db.prepare("SELECT role FROM users WHERE email = 'manager@demo.local'").first();
  assert.equal(manager.role, "manager");
});

test("the rewrite only touches INSERT INTO and is safe to apply twice", () => {
  const sql = "INSERT INTO users (id) VALUES ('x');\n-- a plain comment\n";
  const once = idempotentSeedSql(sql);
  assert.match(once, /^INSERT OR IGNORE INTO users/);
  assert.equal(idempotentSeedSql(once), once, "applying the rewrite again changes nothing");
});
