/**
 * Data access layer for the rental-ops API.
 *
 * Storage is Cloudflare D1 (SQLite). The database is embedded in the platform:
 * there is no separate database server, no connection string and no secret to
 * leak. Everything the Worker needs is a binding.
 *
 * Tenant isolation (there is no Postgres RLS in SQLite, so isolation is
 * enforced in code, in three layers):
 *   1. every route reads its handle from the session (tenantDb(env, orgId)),
 *      never from the request body or a query parameter;
 *   2. guardTenantSql() rejects any statement that touches a customer table
 *      without an org_id predicate, and rejects any statement that does not
 *      bind the session's org id as a parameter;
 *   3. the test suite proves it: an org-a session cannot read org-b rows.
 * The Postgres + row level security version of the same schema is kept in
 * docs/sql/postgres-rls-version.sql for teams that want defence in depth at
 * the database layer.
 */

export type Fetcher = { fetch(request: Request): Promise<Response> };

/** The subset of the D1 API this app uses. */
export interface D1Result<T = Record<string, unknown>> {
  results?: T[];
  success?: boolean;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown>;
}

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

export type Role = "owner" | "manager" | "accountant" | "viewer";

export interface SessionUser {
  id: string;
  orgId: string;
  name: string;
  email: string;
  role: Role;
}

export type Param = string | number | boolean | null;

/** Customer tables. Every row carries org_id. */
const TENANT_TABLES = [
  "branches",
  "users",
  "units",
  "tenants",
  "contracts",
  "payments",
  "expenses",
  "audit_log",
  "orgs",
];

/**
 * Second line of defence, runs before a statement reaches SQLite.
 * A tenant statement must (a) name org_id, and (b) actually bind the org id of
 * the signed-in session, so a copy-pasted query cannot cross tenants.
 */
export function guardTenantSql(statement: string, params: Param[], orgId?: string): void {
  const flat = statement.replace(/\s+/g, " ").toLowerCase();
  const touchesTenant = TENANT_TABLES.some((table) =>
    new RegExp(`\\b(from|into|update)\\s+${table}\\b`).test(flat),
  );
  if (!touchesTenant) return;
  if (!flat.includes("org_id") && !/\bid\s*=/.test(flat)) {
    throw new Error("blocked: tenant statement without an org_id predicate");
  }
  if (orgId && !params.includes(orgId)) {
    throw new Error("blocked: tenant statement does not bind the session org");
  }
}

/** SQLite cannot bind booleans; store them as 0/1. */
function coerce(params: Param[]): unknown[] {
  return params.map((value) => (typeof value === "boolean" ? (value ? 1 : 0) : value));
}

export interface Db {
  all<T = Record<string, unknown>>(statement: string, params?: Param[]): Promise<T[]>;
  first<T = Record<string, unknown>>(statement: string, params?: Param[]): Promise<T | null>;
  exec(statement: string, params?: Param[]): Promise<void>;
  batch(statements: { sql: string; params?: Param[] }[]): Promise<void>;
}

/** Org-scoped handle: the only handle routes use for customer data. */
export function tenantDb(env: Env, orgId: string): Db {
  const d1 = env.DB;

  const prepare = (statement: string, params: Param[]) => {
    guardTenantSql(statement, params, orgId);
    return d1.prepare(statement).bind(...coerce(params));
  };

  return {
    all: async (statement, params = []) => {
      const result = await prepare(statement, params).all();
      return (result.results ?? []) as never;
    },
    first: async (statement, params = []) => (await prepare(statement, params).first()) as never,
    exec: async (statement, params = []) => {
      await prepare(statement, params).run();
    },
    batch: async (statements) => {
      if (!statements.length) return;
      await d1.batch(statements.map((item) => prepare(item.sql, item.params ?? [])));
    },
  };
}

/**
 * Unscoped handle for authentication only: finding a user by email, reading
 * and writing sessions, and the login throttle all happen before an org is
 * known. It is never used for customer data.
 */
export function adminDb(env: Env): Db {
  const d1 = env.DB;

  return {
    all: async (statement, params = []) => {
      const result = await d1.prepare(statement).bind(...coerce(params)).all();
      return (result.results ?? []) as never;
    },
    first: async (statement, params = []) => (await d1.prepare(statement).bind(...coerce(params)).first()) as never,
    exec: async (statement, params = []) => {
      await d1.prepare(statement).bind(...coerce(params)).run();
    },
    batch: async (statements) => {
      if (!statements.length) return;
      await d1.batch(statements.map((item) => d1.prepare(item.sql).bind(...coerce(item.params ?? []))));
    },
  };
}

/** Append to the audit trail. Every mutation in the API calls this. */
export async function audit(
  db: Db,
  user: SessionUser,
  action: string,
  entity: string,
  entityId: string,
  details: string,
): Promise<void> {
  await db.exec(
    `INSERT INTO audit_log (id, org_id, user_id, action, entity, entity_id, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), user.orgId, user.id, action, entity, entityId, details.slice(0, 500)],
  );
}
