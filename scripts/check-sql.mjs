import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const db = new DatabaseSync(":memory:");
for (const file of ["migrations/0001_init.sql", "migrations/0002_seed.sql"]) {
  db.exec(readFileSync(file, "utf8"));
  console.log("ok:", file);
}
const q = (sql) => db.prepare(sql).all();
console.log("units:", q("SELECT status, COUNT(*) n FROM units GROUP BY status"));
console.log("contracts:", q("SELECT COUNT(*) n FROM contracts")[0]);
console.log("payments:", q("SELECT status, COUNT(*) n, SUM(amount)/100.0 egp FROM payments GROUP BY status"));
console.log("overdue:", q("SELECT COUNT(*) n, SUM(amount)/100.0 egp FROM payments WHERE status='مستحق' AND due_date < '2026-12-06'")[0]);
console.log("login user:", q("SELECT email, role FROM users"));
