/**
 * Test suite: the security and correctness claims in the README, proved.
 * Runs the real Hono app against a real SQLite database (node:sqlite),
 * seeded with the same synthetic demo data the demo uses.
 *
 *   npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createLocalD1 } from "../scripts/local-db.mjs";

const { default: app } = await import("../.tmp/server.mjs");
const { guardTenantSql } = await import("../.tmp/db.mjs");

const PASSWORD = process.env.DEMO_PASSWORD;
if (!PASSWORD) {
  console.error("DEMO_PASSWORD is required to run the tests (it is the password of the demo accounts).");
  process.exit(1);
}

function boot() {
  const db = createLocalD1({ apply: true });
  const env = { DB: db };
  const call = (path, init) => app.request("https://x.test" + path, init, env);
  const post = (path, body, cookie) =>
    call(path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-requested-with": "fetch", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body ?? {}),
    });
  const patch = (path, body, cookie) =>
    call(path, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-requested-with": "fetch", cookie },
      body: JSON.stringify(body ?? {}),
    });
  const get = (path, cookie) => call(path, { headers: cookie ? { cookie } : {} });

  const login = async (email = "owner@demo.local", password = PASSWORD) => {
    const res = await post("/api/auth/login", { email, password });
    const raw = res.headers.get("set-cookie") || "";
    return { res, cookie: raw.split(";")[0], raw };
  };
  return { db, env, call, get, post, patch, login };
}

test("every customer endpoint rejects an anonymous request", async () => {
  const { get } = boot();
  for (const path of [
    "/api/dashboard",
    "/api/units",
    "/api/tenants",
    "/api/contracts",
    "/api/payments",
    "/api/expenses",
    "/api/audit",
    "/api/users",
    "/api/bootstrap",
  ]) {
    const res = await get(path);
    assert.equal(res.status, 401, path);
  }
});

test("login sets a hardened session cookie and stores only its hash", async () => {
  const { login, db } = boot();
  const { res, cookie, raw } = await login();
  assert.equal(res.status, 200);
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /SameSite=Strict/);
  assert.match(raw, /Path=\//);
  const token = cookie.split("=")[1];
  const rows = (await db.prepare("SELECT token_hash FROM sessions").all()).results;
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, token, "raw session token must never be stored");
  assert.match(rows[0].token_hash, /^[0-9a-f]{64}$/);
});

test("wrong password never authenticates, and the throttle locks the account", async () => {
  const { login, post } = boot();
  const first = await login("owner@demo.local", "wrong-password");
  assert.equal(first.res.status, 401);
  assert.equal(first.cookie, "");

  for (let i = 0; i < 4; i += 1) await login("owner@demo.local", "wrong-password");
  const locked = await login("owner@demo.local", PASSWORD); // correct password, locked out
  assert.equal(locked.res.status, 429);

  const other = await post("/api/dashboard");
  assert.equal(other.status, 401);
});

test("writes require the CSRF header", async () => {
  const { login, call } = boot();
  const { cookie } = await login();
  const res = await call("/api/units", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ code: "X-1", name: "x", kind: "سكني", branchId: "br-maadi", rentAmount: 1000 }),
  });
  assert.equal(res.status, 403);
});

test("roles are enforced on the server, not in the UI", async () => {
  const { login, post, get } = boot();
  const viewer = await login("viewer@demo.local");
  assert.equal((await get("/api/units", viewer.cookie)).status, 200, "viewer can read");
  assert.equal(
    (await post("/api/units", { code: "V-1", name: "x", kind: "سكني", branchId: "br-maadi", rentAmount: 1000 }, viewer.cookie)).status,
    403,
    "viewer cannot write",
  );
  assert.equal((await get("/api/users", viewer.cookie)).status, 403, "viewer cannot list users");

  const accountant = await login("accountant@demo.local");
  const payment = await post("/api/payments", { contractId: "nope", dueDate: "2027-01-01", amount: 100 }, accountant.cookie);
  assert.equal(payment.status, 404, "accountant reaches the money route (contract lookup fails, not the role check)");
  assert.equal(
    (await post("/api/units", { code: "A-9", name: "x", kind: "سكني", branchId: "br-maadi", rentAmount: 1000 }, accountant.cookie)).status,
    403,
  );
});

test("a second company's data is invisible: cross-tenant reads and writes fail", async () => {
  const { db, login, get, patch, post } = boot();
  db.exec(`INSERT INTO orgs (id, name) VALUES ('org-b', 'شركة تانية');
           INSERT INTO branches (id, org_id, name, city) VALUES ('br-b', 'org-b', 'فرع ب', 'الجيزة');
           INSERT INTO users (id, org_id, name, email, password_hash, role)
             VALUES ('usr-b', 'org-b', 'مستخدم ب', 'b@demo.local', 'x', 'owner');
           INSERT INTO tenants (id, org_id, name, phone) VALUES ('tnt-b', 'org-b', 'مستأجر ب', '0100');
           INSERT INTO units (id, org_id, branch_id, code, name, kind, rent_amount)
             VALUES ('unit-b', 'org-b', 'br-b', 'B-001', 'وحدة ب', 'سكني', 100000);
           INSERT INTO contracts (id, org_id, unit_id, tenant_id, start_date, end_date, rent_amount, status)
             VALUES ('ctr-b', 'org-b', 'unit-b', 'tnt-b', '2026-01-01', '2026-12-31', 100000, 'ساري');
           INSERT INTO payments (id, org_id, contract_id, due_date, amount, status)
             VALUES ('pay-b', 'org-b', 'ctr-b', '2026-12-01', 100000, 'مستحق');`);

  const a = await login("owner@demo.local");
  const units = await (await get("/api/units?limit=100", a.cookie)).json();
  assert.ok(!units.rows.some((row) => row.id === "unit-b"), "org-b unit must not appear");
  assert.ok(units.rows.every((row) => row.code !== "B-001"));

  const tenants = await (await get("/api/tenants?limit=100", a.cookie)).json();
  assert.ok(!tenants.rows.some((row) => row.id === "tnt-b"));

  const payments = await (await get("/api/payments?limit=100", a.cookie)).json();
  assert.ok(!payments.rows.some((row) => row.id === "pay-b"));

  const dashboard = await (await get("/api/dashboard", a.cookie)).json();
  assert.equal(dashboard.units.total, 12, "dashboard counts only the signed-in company");

  assert.equal((await patch("/api/units/unit-b", { status: "صيانة" }, a.cookie)).status, 404, "cannot patch another company's unit");
  assert.equal((await post("/api/payments/pay-b/pay", { method: "نقدي" }, a.cookie)).status, 404, "cannot collect another company's payment");
  assert.equal((await post("/api/contracts/ctr-b/terminate", {}, a.cookie)).status, 404, "cannot terminate another company's contract");
});

test("the query guard refuses tenant statements that do not bind the session org", () => {
  assert.throws(() => guardTenantSql("SELECT * FROM units", []), /org_id/);
  assert.throws(() => guardTenantSql("SELECT * FROM units WHERE org_id = ?", ["org-b"], "org-nile-01"), /session org/);
  assert.throws(() => guardTenantSql("UPDATE payments SET status = 'ملغي'", []), /org_id/);
  assert.doesNotThrow(() => guardTenantSql("SELECT * FROM units WHERE org_id = ?", ["org-nile-01"], "org-nile-01"));
  assert.doesNotThrow(() => guardTenantSql("SELECT 1", [], "org-nile-01"));
});

test("a contract schedules its dues, flips the unit to rented, and terminating it frees the unit", async () => {
  const { login, post, get } = boot();
  const owner = await login();
  const tenants = await (await get("/api/tenants?limit=1", owner.cookie)).json();
  const unit = await (
    await post("/api/units", { code: "T-777", name: "وحدة عقد", kind: "سكني", branchId: "br-maadi", rentAmount: 4500 }, owner.cookie)
  ).json();

  const created = await post(
    "/api/contracts",
    {
      unitId: unit.id,
      tenantId: tenants.rows[0].id,
      startDate: "2027-01-01",
      endDate: "2027-06-30",
      rentAmount: 4500,
      billingCycle: "شهري",
    },
    owner.cookie,
  );
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.scheduledPayments, 6);

  const after = await (await get("/api/units?q=T-777", owner.cookie)).json();
  assert.equal(after.rows[0].status, "مؤجرة");

  const again = await post(
    "/api/contracts",
    { unitId: unit.id, tenantId: tenants.rows[0].id, startDate: "2027-07-01", endDate: "2027-12-31", rentAmount: 4500 },
    owner.cookie,
  );
  assert.equal(again.status, 409, "a rented unit cannot take a second active contract");

  assert.equal((await post(`/api/contracts/${body.id}/terminate`, {}, owner.cookie)).status, 200);
  const freed = await (await get("/api/units?q=T-777", owner.cookie)).json();
  assert.equal(freed.rows[0].status, "متاحة");

  const payments = await (await get("/api/payments?limit=100", owner.cookie)).json();
  const mine = payments.rows.filter((row) => row.contract_id === body.id);
  assert.ok(mine.length === 6 && mine.every((row) => row.status === "ملغي"), "open dues are cancelled with the contract");
});

test("input validation rejects junk before it reaches the database", async () => {
  const { login, post, get } = boot();
  const owner = await login();
  const tenants = await (await get("/api/tenants?limit=1", owner.cookie)).json();
  assert.equal((await post("/api/units", { code: "", name: "x", kind: "سكني", branchId: "br-maadi", rentAmount: 100 }, owner.cookie)).status, 400);
  assert.equal((await post("/api/units", { code: "K-1", name: "x", kind: "مصنع", branchId: "br-maadi", rentAmount: 100 }, owner.cookie)).status, 400);
  assert.equal((await post("/api/units", { code: "K-2", name: "x", kind: "سكني", branchId: "ghost", rentAmount: 100 }, owner.cookie)).status, 404);
  assert.equal((await post("/api/expenses", { branchId: "br-maadi", category: "كهرباء", amount: 0 }, owner.cookie)).status, 400);
  assert.equal(
    (await post("/api/contracts", { unitId: "x", tenantId: tenants.rows[0].id, startDate: "2027-06-01", endDate: "2027-01-01", rentAmount: 100 }, owner.cookie)).status,
    400,
    "end before start",
  );
  assert.equal(
    (await post("/api/contracts", { unitId: "x", tenantId: tenants.rows[0].id, startDate: "2027-13-01", endDate: "2027-01-01", rentAmount: 100 }, owner.cookie)).status,
    400,
    "impossible date",
  );
  assert.equal((await post("/api/users", { name: "x", email: "x@y.z", password: "short", role: "viewer" }, owner.cookie)).status, 400, "weak password");
});

test("a payment cannot be collected twice and amounts stay integer piastres", async () => {
  const { login, post, get } = boot();
  const owner = await login();
  const payments = await (await get("/api/payments?limit=5", owner.cookie)).json();
  const open = payments.rows.find((row) => row.status === "مستحق");
  assert.equal((await post(`/api/payments/${open.id}/pay`, { method: "نقدي" }, owner.cookie)).status, 200);
  assert.equal((await post(`/api/payments/${open.id}/pay`, { method: "نقدي" }, owner.cookie)).status, 409, "cannot collect the same due twice");
  const rows = await (await get("/api/payments?limit=100", owner.cookie)).json();
  const paid = rows.rows.find((row) => row.id === open.id);
  assert.equal(paid.status, "مدفوع");
  assert.ok(Number.isInteger(paid.amount), "amount is an integer number of piastres");
});

test("the session cookie is Secure on HTTPS behind a proxy, and HSTS is sent", async () => {
  const { call, post, env } = boot();
  const loginBody = JSON.stringify({ email: "owner@demo.local", password: PASSWORD });
  const loginInit = (extra = {}) => ({
    method: "POST",
    headers: { "content-type": "application/json", "x-requested-with": "fetch", ...extra },
    body: loginBody,
  });

  // Render terminates TLS and forwards plain http: the header is what says https.
  const proxied = await app.request("http://x.test/api/auth/login", loginInit({ "x-forwarded-proto": "https" }), env);
  assert.equal(proxied.status, 200);
  assert.match(proxied.headers.get("set-cookie") || "", /;\s*Secure/i, "proxied https login must set a Secure cookie");
  assert.equal(proxied.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");

  // A request that is already https (Cloudflare Workers, tests) is secure too.
  const direct = await post("/api/auth/login", { email: "owner@demo.local", password: PASSWORD });
  assert.match(direct.headers.get("set-cookie") || "", /;\s*Secure/i, "https login must set a Secure cookie");

  // Plain http (local dev) must stay usable: a Secure cookie is never sent back over http.
  const plain = await app.request("http://x.test/api/auth/login", loginInit(), env);
  assert.equal(plain.status, 200);
  assert.doesNotMatch(plain.headers.get("set-cookie") || "", /Secure/i, "http login must not set a Secure cookie");

  // Logout clears the cookie with the same Secure flag it was set with.
  const cookie = (proxied.headers.get("set-cookie") || "").split(";")[0];
  const out = await app.request(
    "http://x.test/api/auth/logout",
    { method: "POST", headers: { cookie, "x-requested-with": "fetch", "x-forwarded-proto": "https" } },
    env,
  );
  assert.equal(out.status, 200);
  assert.match(out.headers.get("set-cookie") || "", /;\s*Secure/i, "clearing the cookie keeps the Secure flag");

  // Every API response carries HSTS, not only the login.
  const health = await call("/api/health");
  assert.equal(health.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
});

test("a failed guess from one address cannot lock the account for everybody", async () => {
  const { env } = boot();
  const attempt = (ip, password) =>
    app.request(
      "https://x.test/api/auth/login",
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-requested-with": "fetch", "x-forwarded-for": ip },
        body: JSON.stringify({ email: "owner@demo.local", password }),
      },
      env,
    );

  // The demo emails are public, so anyone can guess at the owner account.
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await attempt("203.0.113.9", "wrong-password")).status, 401);
  }
  assert.equal((await attempt("203.0.113.9", PASSWORD)).status, 429, "the address that guessed wrong is throttled");

  // ...and that must not shut the owner out from anywhere else.
  const elsewhere = await attempt("198.51.100.7", PASSWORD);
  assert.equal(elsewhere.status, 200, "another visitor can still sign in as the owner");
  assert.match(elsewhere.headers.get("set-cookie") || "", /HttpOnly/);
});

test("an unknown email fails like a wrong password and creates no session", async () => {
  const { db, post } = boot();
  const res = await post("/api/auth/login", { email: "nobody@demo.local", password: "whatever" });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("set-cookie"), null);
  const sessions = await db.prepare("SELECT COUNT(*) AS n FROM sessions").first();
  assert.equal(sessions.n, 0);
});
