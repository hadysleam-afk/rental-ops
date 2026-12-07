/**
 * Demo seeding that can run on every boot.
 *
 * The seed file is a plain list of INSERTs with fixed ids. Running it as it is
 * works exactly once: the second run dies on the first duplicate row, so a
 * database that ended up half-seeded could never be completed again — and the
 * old boot check (seed only when `orgs` is empty) would not even try.
 *
 * Here every `INSERT INTO` becomes `INSERT OR IGNORE INTO`, so:
 *   - rows that already exist are left exactly as they are (a demo account
 *     whose password changed keeps working, a payment already collected stays
 *     collected),
 *   - rows that are missing are filled in, whether this is a first boot, a
 *     boot on a fresh disk, or a boot on a database that stopped halfway.
 *
 * The seed file itself is not modified and nothing is regenerated.
 */
import { readFileSync } from "node:fs";

/** Tables the demo cannot work without; a zero here means the seed did not land. */
export const CORE_TABLES = [
  "orgs",
  "users",
  "branches",
  "units",
  "tenants",
  "contracts",
  "payments",
  "expenses",
];

export function idempotentSeedSql(sql) {
  return sql.replace(/\bINSERT INTO\b/g, "INSERT OR IGNORE INTO");
}

export async function seedDemoData(db, seedPath = "./migrations/0002_seed.sql") {
  const sql = idempotentSeedSql(readFileSync(seedPath, "utf8"));
  try {
    db.exec(sql);
  } catch (error) {
    // A broken statement must not keep the app from booting: keep what the
    // database already has and report it loudly below.
    console.error("seed pass failed, keeping the rows already in the database:", error);
  }
  const counts = {};
  for (const table of CORE_TABLES) {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
    counts[table] = row?.n ?? 0;
  }
  const empty = CORE_TABLES.filter((table) => counts[table] === 0);
  if (empty.length) console.error("seed incomplete, empty tables:", empty.join(", "));
  return { counts, empty };
}
