// End-to-end smoke test: real Hono app + real SQLite (in-memory) + seeded data.
import { createLocalD1 } from "./scripts/local-db.mjs";

const PASSWORD = process.env.DEMO_PASSWORD;
if (!PASSWORD) {
  console.error("DEMO_PASSWORD is required to run the smoke test (it is the password of the demo accounts).");
  process.exit(1);
}

const env = { DB: createLocalD1({ apply: true }) };
const { default: app } = await import("./.tmp/server.mjs");
const call = (path, init) => app.request("https://x.test" + path, init, env);
const json = (body) => ({ method: "POST", headers: { "content-type": "application/json", "x-requested-with": "fetch" }, body: JSON.stringify(body) });

const bad = await call("/api/dashboard");
console.log("no-auth", bad.status, bad.status === 401 ? "OK" : "FAIL");

const wrong = await call("/api/auth/login", json({ email: "owner@demo.local", password: "nope" }));
console.log("bad-password", wrong.status, wrong.status === 401 ? "OK" : "FAIL");

const login = await call("/api/auth/login", json({ email: "owner@demo.local", password: PASSWORD }));
const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
console.log("login", login.status, cookie ? "cookie-ok" : "FAIL");

const auth = { cookie, "x-requested-with": "fetch" };
const dash = await call("/api/dashboard", { headers: auth });
const dj = await dash.json();
console.log("dashboard", dash.status, JSON.stringify({ units: dj.units, money: dj.money, contracts: dj.activeContracts }).slice(0, 240));

const units = await call("/api/units?limit=5", { headers: auth });
const uj = await units.json();
console.log("units", units.status, "total", uj.total, "first", uj.rows?.[0]?.code, uj.rows?.[0]?.tenant_name);

const late = await call("/api/payments?status=متأخر", { headers: auth });
const lj = await late.json();
console.log("payments-late", late.status, "total", lj.total, "first", lj.rows?.[0]?.effective_status);

const rep = await call("/api/reports/collections", { headers: auth });
const rj = await rep.json();
console.log("reports", rep.status, "months", rj.rows?.length, "branches", rj.byBranch?.length, JSON.stringify(rj.rows?.slice(-1)));

const csrf = await call("/api/units", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}" });
console.log("no-csrf-header", csrf.status, csrf.status === 403 ? "OK" : "FAIL");

const created = await call("/api/units", json({ cookie, ...{} }) && { ...json({ code: "T-900", name: "وحدة اختبار", kind: "سكني", branchId: "br-maadi", rentAmount: 5000 }), headers: { ...json({}).headers, cookie } });
const cj = await created.json();
console.log("create-unit", created.status, cj.id ? "OK" : JSON.stringify(cj));

const tenantList = await (await call("/api/tenants?limit=5", { headers: auth })).json();
const tenantId = tenantList.rows?.[0]?.id;
const contract = await call("/api/contracts", { ...json({ unitId: cj.id, tenantId, startDate: "2027-01-01", endDate: "2027-06-30", rentAmount: 5000, billingCycle: "شهري" }), headers: { ...json({}).headers, cookie } });
const coj = await contract.json();
console.log("create-contract", contract.status, "payments", coj.scheduledPayments);

const audit = await call("/api/audit", { headers: auth });
const aj = await audit.json();
console.log("audit", audit.status, "rows", aj.total, "latest", aj.rows?.[0]?.action);
