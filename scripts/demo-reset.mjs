/**
 * Put the demo back the way the seed describes it.
 *
 * The demo is public: anyone with the shared account can edit units, collect
 * payments and delete rows. When that goes too far, a redeploy is a heavy way to
 * get the sample data back, so this restores it in place:
 *
 *   1. keep a copy of the accounts that are not part of the seed (the presenter
 *      login the host adds from its environment, or an account the owner made
 *      during a demo),
 *   2. empty the seeded tables, children first, with foreign keys on,
 *   3. run the same seed the boot runs (scripts/seed.mjs — INSERT OR IGNORE, so
 *      it fills an empty database exactly),
 *   4. put the kept accounts back.
 *
 * The seed file is never modified and never regenerated. Sessions are wiped with
 * the users table, so everyone signed in is signed out — that is the point of a
 * reset, not a side effect.
 */
import { readFileSync } from "node:fs";
import { CORE_TABLES, seedDemoData } from "./seed.mjs";

/** Children first: every delete runs with foreign keys on. */
export const RESET_TABLES = [
  "audit_log",
  "sessions",
  "login_attempts",
  "payments",
  "expenses",
  "contracts",
  "units",
  "tenants",
  "branches",
  "users",
  "orgs",
];

/** The emails the seed itself creates, read from the seed file. */
export function seededEmails(seedPath = "./migrations/0002_seed.sql") {
  const sql = readFileSync(seedPath, "utf8");
  const emails = new Set();
  for (const match of sql.matchAll(/INSERT INTO users[^;]*?'([^']*@[^']*)'/g)) {
    emails.add(match[1].toLowerCase());
  }
  return emails;
}

export async function resetDemoData(db, { seedPath = "./migrations/0002_seed.sql", schemaPaths = [] } = {}) {
  const kept = (await db.prepare(
    `SELECT id, org_id, name, email, password_hash, role, is_active FROM users`,
  ).all()).results ?? [];
  const seeded = seededEmails(seedPath);

  for (const path of schemaPaths) db.exec(readFileSync(path, "utf8"));
  for (const table of RESET_TABLES) await db.prepare(`DELETE FROM ${table}`).run();

  const seed = await seedDemoData(db, seedPath);

  const restored = [];
  for (const row of kept) {
    if (seeded.has(String(row.email).toLowerCase())) continue;
    try {
      await db
        .prepare(
          `INSERT OR IGNORE INTO users (id, org_id, name, email, password_hash, role, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(row.id, row.org_id, row.name, row.email, row.password_hash, row.role, row.is_active)
        .run();
      restored.push(row.email);
    } catch (error) {
      // An account that cannot be put back (its organisation is gone) must not
      // stop the reset: the seeded data is what the caller asked for.
      console.error(`reset: could not restore ${row.email}:`, error);
    }
  }

  return { ...seed, tables: CORE_TABLES, restored };
}
