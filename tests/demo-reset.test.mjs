/**
 * Test suite: the demo reset restores the seeded data and keeps real accounts.
 *
 * The reset lives in scripts/demo-reset.mjs so it can be tested without an HTTP
 * server; server.mjs only wires it to POST /api/demo/reset.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createLocalD1 } from "../scripts/local-db.mjs";
import { resetDemoData, seededEmails } from "../scripts/demo-reset.mjs";

const count = async (db, table) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;
const userExists = async (db, email) =>
  (await db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = ?").bind(email).first()).n === 1;

test("the seed file's own accounts are known, so a reset does not lose them", () => {
  const seeded = seededEmails();
  for (const email of ["owner@demo.local", "manager@demo.local", "accountant@demo.local", "viewer@demo.local"]) {
    assert.ok(seeded.has(email), `${email} must be recognised as seeded`);
  }
  assert.ok(!seeded.has("presenter@demo.local"), "an account the host adds is not part of the seed");
});

test("reset puts the demo data back and keeps accounts created on top of it", async () => {
  const db = createLocalD1({ apply: true });
  const payments = await count(db, "payments");
  const units = await count(db, "units");

  // What a visitor with the shared login can do to a public demo.
  await db.prepare("DELETE FROM payments").run();
  await db.prepare("INSERT INTO tenants (id, org_id, name) VALUES ('junk', 'org-nile-01', 'junk')").run();
  await db.prepare("INSERT INTO login_attempts (email, ip, count, first_at, locked_until) VALUES ('x@y.z', '1.2.3.4', 9, 1, 99999999999)").run();
  // An account the owner or the host added: the presenter login.
  await db
    .prepare(
      `INSERT INTO users (id, org_id, name, email, password_hash, role)
       VALUES ('usr-presenter', 'org-nile-01', 'Presenter', 'presenter@rental-ops.local', 'pbkdf2$150000$c2FsdA==$aGFzaA==', 'owner')`,
    )
    .run();

  const result = await resetDemoData(db);

  assert.equal(await count(db, "payments"), payments, "payments are back");
  assert.equal(await count(db, "units"), units, "units are back");
  assert.equal(await count(db, "tenants"), 8, "the junk row is gone");
  assert.equal(await count(db, "login_attempts"), 0, "stale locks are cleared");
  assert.ok(await userExists(db, "viewer@demo.local"), "the seeded viewer survives");
  assert.ok(await userExists(db, "presenter@rental-ops.local"), "an account made on top of the seed survives");
  assert.deepEqual(result.empty, [], "no core table is left empty");
  assert.deepEqual(result.restored, ["presenter@rental-ops.local"]);
});

test("reset also repairs a database whose tables were dropped", async () => {
  const db = createLocalD1({ apply: true });
  await db.prepare("DROP TABLE payments").run();

  const result = await resetDemoData(db, { schemaPaths: ["./migrations/0001_init.sql"] });

  assert.equal(result.empty.length, 0);
  assert.ok((await count(db, "payments")) > 0);
});
