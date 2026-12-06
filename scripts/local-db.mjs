/**
 * A D1-compatible database for local development and tests.
 *
 * The production code talks to the D1 API (prepare / bind / all / first / run /
 * batch). SQLite itself ships inside Node 22 as node:sqlite, so the same SQL
 * runs locally with no server, no Docker and no connection string. This shim
 * implements just that surface, which is why the API code has no
 * "if (local)" branch anywhere.
 */
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const coerce = (values) => values.map((v) => (typeof v === "boolean" ? (v ? 1 : 0) : v === undefined ? null : v));

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...values) {
    return new Statement(this.db, this.sql, coerce(values));
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...this.params), success: true };
  }
  async first() {
    const rows = this.db.prepare(this.sql).all(...this.params);
    return rows.length ? rows[0] : null;
  }
  async run() {
    return this.db.prepare(this.sql).run(...this.params);
  }
}

class LocalD1 {
  constructor(file) {
    this.raw = new DatabaseSync(file);
    this.raw.exec("PRAGMA foreign_keys = ON");
  }
  prepare(sql) {
    return new Statement(this.raw, sql);
  }
  async batch(statements) {
    const out = [];
    for (const statement of statements) out.push(await statement.run());
    return out;
  }
  exec(sql) {
    this.raw.exec(sql);
  }
  close() {
    this.raw.close();
  }
}

export function createLocalD1({ file = ":memory:", apply = true, dir = "migrations" } = {}) {
  const db = new LocalD1(file);
  if (apply) {
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(join(dir, name), "utf8"));
    }
  }
  return db;
}
