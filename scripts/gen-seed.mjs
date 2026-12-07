// Generates migrations/0002_seed.sql with synthetic demo data (no real people).
// Passwords are hashed with the same PBKDF2 parameters the Worker uses.
import { writeFileSync } from "node:fs";
import { webcrypto as crypto } from "node:crypto";

const DEMO_PASSWORD = process.env.DEMO_PASSWORD;
if (!DEMO_PASSWORD) {
  console.error(
    "DEMO_PASSWORD is required to generate the seed (it is the password of the demo accounts).\n" +
      "Set it for this command only, for example:  DEMO_PASSWORD='<password>' node scripts/gen-seed.mjs",
  );
  process.exit(1);
}

const ITERATIONS = 150_000;
const enc = new TextEncoder();

const b64 = (bytes) => Buffer.from(bytes).toString("base64");

async function hashPassword(password, saltSeed) {
  const salt = new Uint8Array(16);
  salt.set(Buffer.from(saltSeed.padEnd(16, "0").slice(0, 16)));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
    key,
    256,
  );
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(new Uint8Array(bits))}`;
}

// Deterministic pseudo random so the seed file is stable between runs.
let seed = 20261206;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const ORG = "org-nile-01";
const branches = [
  { id: "br-maadi", name: "فرع المعادي", city: "القاهرة" },
  { id: "br-nasr", name: "فرع مدينة نصر", city: "القاهرة" },
  { id: "br-alex", name: "فرع سموحة", city: "الإسكندرية" },
];

// Note: migrations/0002_seed.sql also carries a hand-added read-only viewer row
// (usr-demo-viewer) that this generator does not produce. Re-add it after regenerating.
// Note: the committed seed gives each demo account its own random password (kept in the
// vault), not one shared DEMO_PASSWORD. Regenerating this file would set them all to
// DEMO_PASSWORD again, so rewrite those hashes afterwards if you regenerate.
const users = [
  { id: "usr-owner", name: "محمود عبد الرحمن", email: "owner@demo.local", role: "owner" },
  { id: "usr-manager", name: "سارة فتحي", email: "manager@demo.local", role: "manager" },
  { id: "usr-accountant", name: "كريم الشاذلي", email: "accountant@demo.local", role: "accountant" },
  { id: "usr-viewer", name: "نور حسن", email: "viewer@demo.local", role: "viewer" },
];

const unitSeed = [
  ["A-101", "شقة ١٠١ — الدور الأول", "سكني", "br-maadi", 110, 8500, "مؤجرة"],
  ["A-102", "شقة ١٠٢ — الدور الأول", "سكني", "br-maadi", 95, 7200, "مؤجرة"],
  ["A-201", "شقة ٢٠١ — الدور الثاني", "سكني", "br-maadi", 130, 9800, "متاحة"],
  ["A-202", "شقة ٢٠٢ — الدور الثاني", "سكني", "br-maadi", 100, 7600, "مؤجرة"],
  ["B-01", "محل تجاري — واجهة الشارع", "تجاري", "br-nasr", 60, 15000, "مؤجرة"],
  ["B-02", "مكتب إداري — الدور الثالث", "تجاري", "br-nasr", 75, 12000, "مؤجرة"],
  ["B-03", "مخزن أرضي", "تجاري", "br-nasr", 140, 9000, "صيانة"],
  ["C-11", "شقة ١١ — برج البحر", "سكني", "br-alex", 120, 11000, "مؤجرة"],
  ["C-12", "شقة ١٢ — برج البحر", "سكني", "br-alex", 105, 9500, "متاحة"],
  ["EQ-01", "لودر صغير — موديل ٢٠٢١", "معدات", "br-alex", 0, 22000, "مؤجرة"],
  ["EQ-02", "سقالة معدنية — ٥٠ متر", "معدات", "br-alex", 0, 4500, "متاحة"],
  ["EQ-03", "مولد كهرباء ٦٠ ك.ف.أ", "معدات", "br-maadi", 0, 7000, "صيانة"],
];

const tenantNames = [
  ["أحمد سيد إبراهيم", "01000000011"],
  ["منى عبد الله", "01000000012"],
  ["شركة دلتا للتوريدات", "01000000013"],
  ["حسام الدين فؤاد", "01000000014"],
  ["ياسمين طارق", "01000000015"],
  ["مؤسسة النخبة للمقاولات", "01000000016"],
  ["عمرو خالد", "01000000017"],
  ["هبة مصطفى", "01000000018"],
];

const contractPlan = [
  ["A-101", 0, "2026-02-01", "2027-01-31", 8500, "شهري"],
  ["A-102", 1, "2026-03-01", "2027-02-28", 7200, "شهري"],
  ["A-202", 2, "2026-01-15", "2026-12-31", 7600, "شهري"],
  ["B-01", 3, "2026-04-01", "2027-03-31", 15000, "ربع سنوي"],
  ["B-02", 4, "2026-05-01", "2027-04-30", 12000, "شهري"],
  ["C-11", 5, "2026-06-01", "2027-05-31", 11000, "شهري"],
  ["EQ-01", 6, "2026-07-01", "2027-06-30", 22000, "شهري"],
];

const expenses = [
  ["br-maadi", "صيانة", 180000, "2026-07-12", "إصلاح سباكة الدور الأول"],
  ["br-maadi", "نظافة", 45000, "2026-08-03", "تنظيف شهري"],
  ["br-nasr", "كهرباء", 260000, "2026-08-19", "فاتورة كهرباء المشترك"],
  ["br-alex", "صيانة", 320000, "2026-09-02", "صيانة لودر"],
  ["br-maadi", "أمن", 150000, "2026-09-15", "بدل حراسة"],
  ["br-nasr", "تسويق", 90000, "2026-10-04", "تصوير وإعلان للوحدات الشاغرة"],
  ["br-alex", "كهرباء", 210000, "2026-10-21", "فاتورة كهرباء"],
  ["br-maadi", "مياه", 60000, "2026-11-02", "فاتورة مياه"],
  ["br-nasr", "صيانة", 175000, "2026-11-11", "صيانة مصعد"],
  ["br-alex", "نظافة", 40000, "2026-11-25", "تنظيف برج البحر"],
  ["br-maadi", "مستلزمات", 35000, "2026-12-01", "مستلزمات مكتب"],
  ["br-nasr", "كهرباء", 280000, "2026-12-02", "فاتورة كهرباء"],
];

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const money = (egp) => Math.round(egp * 100);

function addMonths(iso, months) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

const lines = [];
lines.push("-- Generated by scripts/gen-seed.mjs — synthetic demo data only.");
lines.push("PRAGMA foreign_keys = ON;");
lines.push(`INSERT INTO orgs (id, name) VALUES (${quote(ORG)}, ${quote("شركة النيل لإدارة الأملاك")});`);

for (const b of branches) {
  lines.push(`INSERT INTO branches (id, org_id, name, city) VALUES (${quote(b.id)}, ${quote(ORG)}, ${quote(b.name)}, ${quote(b.city)});`);
}

for (const [index, u] of users.entries()) {
  const hash = await hashPassword(DEMO_PASSWORD, `demo-salt-${index}`);
  lines.push(
    `INSERT INTO users (id, org_id, name, email, password_hash, role) VALUES (${quote(u.id)}, ${quote(ORG)}, ${quote(u.name)}, ${quote(u.email)}, ${quote(hash)}, ${quote(u.role)});`,
  );
}

const unitIds = new Map();
for (const [code, name, kind, branch, area, rent, status] of unitSeed) {
  const id = `unit-${code.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
  unitIds.set(code, id);
  lines.push(
    `INSERT INTO units (id, org_id, branch_id, code, name, kind, area_m2, rent_amount, status) VALUES (${quote(id)}, ${quote(ORG)}, ${quote(branch)}, ${quote(code)}, ${quote(name)}, ${quote(kind)}, ${area}, ${money(rent)}, ${quote(status)});`,
  );
}

const tenantIds = [];
for (const [index, [name, phone]] of tenantNames.entries()) {
  const id = `ten-${index + 1}`;
  tenantIds.push(id);
  lines.push(
    `INSERT INTO tenants (id, org_id, name, phone, national_id, email) VALUES (${quote(id)}, ${quote(ORG)}, ${quote(name)}, ${quote(phone)}, ${quote(`2${String(90000000000000 + index)}`)}, ${quote(`tenant${index + 1}@demo.local`)});`,
  );
}

let paymentCount = 0;
for (const [index, [code, tenantIndex, start, end, rent, cycle]] of contractPlan.entries()) {
  const id = `con-${index + 1}`;
  const step = cycle === "ربع سنوي" ? 3 : 12 === 12 && cycle === "سنوي" ? 12 : 1;
  lines.push(
    `INSERT INTO contracts (id, org_id, unit_id, tenant_id, start_date, end_date, rent_amount, deposit, billing_cycle, status) VALUES (${quote(id)}, ${quote(ORG)}, ${quote(unitIds.get(code))}, ${quote(tenantIds[tenantIndex])}, ${quote(start)}, ${quote(end)}, ${money(rent)}, ${money(rent)}, ${quote(cycle)}, 'ساري');`,
  );
  let due = start;
  let guard = 0;
  while (due <= end && guard < 24) {
    paymentCount += 1;
    const isPast = due < "2026-12-06";
    const paid = isPast && rnd() > 0.22;
    const paidAt = paid ? due : null;
    const method = paid ? pick(["نقدي", "تحويل بنكي", "شيك", "محفظة إلكترونية"]) : null;
    lines.push(
      `INSERT INTO payments (id, org_id, contract_id, due_date, amount, paid_at, method, status) VALUES (${quote(`pay-${paymentCount}`)}, ${quote(ORG)}, ${quote(id)}, ${quote(due)}, ${money(rent)}, ${paidAt ? quote(paidAt) : "NULL"}, ${method ? quote(method) : "NULL"}, ${quote(paid ? "مدفوع" : "مستحق")});`,
    );
    due = addMonths(due, step);
    guard += 1;
  }
}

for (const [index, [branch, category, amount, spentOn, note]] of expenses.entries()) {
  lines.push(
    `INSERT INTO expenses (id, org_id, branch_id, category, amount, spent_on, note) VALUES (${quote(`exp-${index + 1}`)}, ${quote(ORG)}, ${quote(branch)}, ${quote(category)}, ${amount}, ${quote(spentOn)}, ${quote(note)});`,
  );
}

lines.push(
  `INSERT INTO audit_log (id, org_id, user_id, action, entity, entity_id, details) VALUES (${quote("aud-1")}, ${quote(ORG)}, ${quote("usr-owner")}, 'create', 'contract', ${quote("con-1")}, 'تم إنشاء العقد وجدولة الدفعات');`,
);
lines.push(
  `INSERT INTO audit_log (id, org_id, user_id, action, entity, entity_id, details) VALUES (${quote("aud-2")}, ${quote(ORG)}, ${quote("usr-accountant")}, 'pay', 'payment', ${quote("pay-3")}, 'تحويل بنكي');`,
);

writeFileSync(new URL("../migrations/0002_seed.sql", import.meta.url), `${lines.join("\n")}\n`, "utf8");
console.log(`seed written: ${lines.length} statements, ${paymentCount} payments`);
