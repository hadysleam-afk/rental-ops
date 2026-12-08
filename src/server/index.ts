import { Hono } from "hono";
import type { Db, Env, Role, SessionUser } from "./db";
import { adminDb, audit, tenantDb } from "./db";
import {
  clearCookie,
  createSession,
  destroySession,
  hashPassword,
  readCookie,
  sessionCookie,
  sessionUser,
  verifyPassword,
} from "./auth";

type Vars = { user: SessionUser; db: Db };

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

const LOGIN_WINDOW_SECONDS = 600;
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCK_SECONDS = 900;

/**
 * Hash of a password nobody knows, used when the email is not in the database.
 *
 * Without it an unknown email answers in microseconds and a real one in ~150 ms
 * of PBKDF2, so the login form would answer "does this account exist?". The
 * value is a normal PBKDF2 string (150k iterations, 16 byte salt) that matches
 * no password: it only exists so both branches do the same work.
 */
const DUMMY_PASSWORD_HASH =
  "pbkdf2$150000$lMnxVqnpDGGSiRUBolnbKw==$PsG9Mbbv017xm3s9rQhUvpzncb/ewfajk6dKTyZmlXg=";

/* ------------------------------------------------------------------ helpers */

const today = (): string => new Date().toISOString().slice(0, 10);
const month = (): string => today().slice(0, 7);

function piastres(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

function text(value: unknown, max = 200): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isoDate(value: unknown): string | null {
  const s = text(value, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
}

/**
 * True when the request arrived over HTTPS.
 *
 * Behind a proxy that terminates TLS (Render, most PaaS) the request the app
 * sees is plain http, so the URL alone would say "not secure" on a live HTTPS
 * site. The proxy's x-forwarded-proto header is the part that knows better.
 */
function isSecure(c: any): boolean {
  const forwarded = (c.req.header("x-forwarded-proto") ?? "").split(",")[0].trim().toLowerCase();
  if (forwarded === "https") return true;
  return new URL(c.req.url).protocol === "https:";
}

/**
 * The address the login throttle counts against.
 *
 * The lockout is per (email, address), never per email alone: the demo's
 * accounts are public, so an email-wide lockout let any visitor keep the owner
 * account shut by sending five wrong passwords every quarter of an hour. Keyed
 * by the caller's address, a failed guess only slows down whoever made it.
 */
function clientIp(c: any): string {
  const direct = (c.req.header("cf-connecting-ip") ?? "").trim();
  if (direct) return direct.slice(0, 60);
  const forwarded = (c.req.header("x-forwarded-for") ?? "").split(",")[0].trim();
  return forwarded.slice(0, 60);
}

function paging(url: URL): { limit: number; offset: number; page: number } {
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);
  const limit = Math.min(100, Math.max(5, Number(url.searchParams.get("limit") ?? 25) || 25));
  return { limit, offset: (page - 1) * limit, page };
}

function scheduleDates(start: string, end: string, cycle: string): string[] {
  const step = cycle === "ربع سنوي" ? 3 : cycle === "سنوي" ? 12 : 1;
  const out: string[] = [];
  let cursor = new Date(`${start}T00:00:00Z`);
  const stop = new Date(`${end}T00:00:00Z`);
  while (cursor <= stop && out.length < 120) {
    out.push(cursor.toISOString().slice(0, 10));
    const next = new Date(cursor);
    next.setUTCMonth(next.getUTCMonth() + step);
    cursor = next;
  }
  return out;
}

/* --------------------------------------------------------------- middleware */

app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("X-Frame-Options", "DENY");
  c.header("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  );
});

const PUBLIC_PATHS = new Set(["/api/health", "/api/auth/login"]);

app.use("/api/*", async (c, next) => {
  if (PUBLIC_PATHS.has(new URL(c.req.url).pathname)) return next();
  const user = await sessionUser(adminDb(c.env), readCookie(c.req.header("cookie") ?? null, "sid"));
  if (!user) return c.json({ error: "الجلسة انتهت، سجّل الدخول تاني" }, 401);
  if (c.req.method !== "GET") {
    const requestedWith = c.req.header("x-requested-with");
    if (requestedWith !== "fetch") {
      return c.json({ error: "طلب غير مصرح به" }, 403);
    }
  }
  c.set("user", user);
  c.set("db", tenantDb(c.env, user.orgId));
  return next();
});

function requireRole(...roles: Role[]) {
  return async (c: any, next: any) => {
    const user = c.get("user") as SessionUser;
    if (!roles.includes(user.role)) {
      return c.json({ error: "حسابك مش مسموح له بالعملية دي" }, 403);
    }
    return next();
  };
}

const WRITE_OPERATIONS: Role[] = ["owner", "manager"];
const MONEY_OPERATIONS: Role[] = ["owner", "manager", "accountant"];

/* --------------------------------------------------------------------- auth */

app.get("/api/health", (c) => c.json({ ok: true, time: new Date().toISOString() }));

app.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null);
  const email = text(body?.email, 120).toLowerCase();
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password) return c.json({ error: "البريد وكلمة المرور مطلوبان" }, 400);

  const admin = adminDb(c.env);
  const now = Math.floor(Date.now() / 1000);
  const ip = clientIp(c);
  const attempt = await admin.first<{ count: number; first_at: number; locked_until: number }>(
    `SELECT count, first_at, locked_until FROM login_attempts WHERE email = ? AND ip = ?`,
    [email, ip],
  );
  if (attempt && Number(attempt.locked_until) > now) {
    const minutes = Math.ceil((Number(attempt.locked_until) - now) / 60);
    return c.json({ error: `تم إيقاف المحاولات مؤقتًا. جرّب بعد ${minutes} دقيقة` }, 429);
  }

  const found = await admin.first<{ id: string; org_id: string; password_hash: string; is_active: number }>(
    `SELECT id, org_id, password_hash, is_active FROM users WHERE email = ?`,
    [email],
  );
  // One PBKDF2 run either way (see DUMMY_PASSWORD_HASH): the time to answer
  // must not depend on whether the account exists.
  const matches = await verifyPassword(password, found?.password_hash ?? DUMMY_PASSWORD_HASH);
  const valid = Boolean(found && Number(found.is_active) === 1 && matches);

  if (!valid) {
    const fresh = !attempt || now - Number(attempt.first_at) > LOGIN_WINDOW_SECONDS;
    const count = fresh ? 1 : Number(attempt.count) + 1;
    const locked = count >= LOGIN_MAX_ATTEMPTS ? now + LOGIN_LOCK_SECONDS : 0;
    await admin.exec(
      `INSERT INTO login_attempts (email, ip, count, first_at, locked_until) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(email, ip) DO UPDATE SET count = excluded.count,
         first_at = CASE WHEN excluded.count = 1 THEN excluded.first_at ELSE login_attempts.first_at END,
         locked_until = excluded.locked_until`,
      [email, ip, count, fresh ? now : Number(attempt.first_at), locked],
    );
    return c.json({ error: "البريد أو كلمة المرور غير صحيحة" }, 401);
  }

  const user = found as { id: string; org_id: string; password_hash: string; is_active: number };
  await admin.exec(`DELETE FROM login_attempts WHERE email = ? AND ip = ?`, [email, ip]);
  const { token, maxAge } = await createSession(admin, user.id, ip, c.req.header("user-agent") ?? "");
  const secure = isSecure(c);
  c.header("Set-Cookie", sessionCookie(token, maxAge, secure));
  await audit(
    admin,
    { id: user.id, orgId: user.org_id, name: "", email, role: "viewer" },
    "login",
    "session",
    "",
    "",
  );
  return c.json({ ok: true });
});

app.post("/api/auth/logout", async (c) => {
  const secure = isSecure(c);
  await destroySession(adminDb(c.env), readCookie(c.req.header("cookie") ?? null, "sid"));
  c.header("Set-Cookie", clearCookie(secure));
  return c.json({ ok: true });
});

app.get("/api/auth/me", (c) => c.json({ user: c.get("user") }));

app.get("/api/bootstrap", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const org = await db.first<{ id: string; name: string }>(`SELECT id, name FROM orgs WHERE id = ?`, [
    user.orgId,
  ]);
  const branches = await db.all(`SELECT id, name, city FROM branches WHERE org_id = ? ORDER BY name`, [
    user.orgId,
  ]);
  return c.json({ user, org, branches });
});

/* ---------------------------------------------------------------- dashboard */

app.get("/api/dashboard", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const currentMonth = month();

  const unitRows = await db.all<{ status: string; n: number }>(
    `SELECT status, COUNT(*) AS n FROM units WHERE org_id = ? GROUP BY status`,
    [user.orgId],
  );
  const units = { total: 0, available: 0, rented: 0, maintenance: 0 };
  for (const row of unitRows) {
    units.total += row.n;
    if (row.status === "متاحة") units.available = row.n;
    if (row.status === "مؤجرة") units.rented = row.n;
    if (row.status === "صيانة") units.maintenance = row.n;
  }

  const money = await db.first<{ due: number; collected: number; overdue: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN strftime('%Y-%m', due_date) = ? AND status != 'ملغي' THEN amount END), 0) AS due,
       COALESCE(SUM(CASE WHEN strftime('%Y-%m', due_date) = ? AND status = 'مدفوع' THEN amount END), 0) AS collected,
       COALESCE(SUM(CASE WHEN status = 'مستحق' AND due_date < ? THEN amount END), 0) AS overdue
     FROM payments WHERE org_id = ?`,
    [currentMonth, currentMonth, today(), user.orgId],
  );

  const expenses = await db.first<{ total: number }>(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE org_id = ? AND strftime('%Y-%m', spent_on) = ?`,
    [user.orgId, currentMonth],
  );

  const activeContracts = await db.first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM contracts WHERE org_id = ? AND status = 'ساري'`,
    [user.orgId],
  );

  const expiring = await db.all(
    `SELECT c.id, c.end_date, u.code AS unit_code, t.name AS tenant_name
       FROM contracts c
       JOIN units u ON u.id = c.unit_id
       JOIN tenants t ON t.id = c.tenant_id
      WHERE c.org_id = ? AND c.status = 'ساري' AND c.end_date <= date('now','+45 days')
      ORDER BY c.end_date ASC LIMIT 6`,
    [user.orgId],
  );

  const upcoming = await db.all(
    `SELECT p.id, p.due_date, p.amount, u.code AS unit_code, t.name AS tenant_name
       FROM payments p
       JOIN contracts c ON c.id = p.contract_id
       JOIN units u ON u.id = c.unit_id
       JOIN tenants t ON t.id = c.tenant_id
      WHERE p.org_id = ? AND p.status = 'مستحق'
      ORDER BY p.due_date ASC LIMIT 8`,
    [user.orgId],
  );

  const activity = await db.all(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.created_at, u.name AS user_name
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.org_id = ? ORDER BY a.created_at DESC LIMIT 8`,
    [user.orgId],
  );

  return c.json({
    units: { ...units, occupancy: units.total ? Math.round((units.rented / units.total) * 100) : 0 },
    money: {
      due: money?.due ?? 0,
      collected: money?.collected ?? 0,
      overdue: money?.overdue ?? 0,
      expenses: expenses?.total ?? 0,
      net: (money?.collected ?? 0) - (expenses?.total ?? 0),
    },
    activeContracts: activeContracts?.n ?? 0,
    expiring,
    upcoming,
    activity,
  });
});

/* -------------------------------------------------------------------- units */

app.get("/api/units", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const url = new URL(c.req.url);
  const { limit, offset, page } = paging(url);
  const filters: string[] = ["u.org_id = ?"];
  const params: (string | number)[] = [user.orgId];
  const status = text(url.searchParams.get("status"), 20);
  const branch = text(url.searchParams.get("branch"), 40);
  const search = text(url.searchParams.get("q"), 60);
  if (status) {
    filters.push("u.status = ?");
    params.push(status);
  }
  if (branch) {
    filters.push("u.branch_id = ?");
    params.push(branch);
  }
  if (search) {
    filters.push("(u.code LIKE ? OR u.name LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  const where = filters.join(" AND ");
  const rows = await db.all(
    `SELECT u.*, b.name AS branch_name,
            (SELECT t.name FROM contracts c JOIN tenants t ON t.id = c.tenant_id
              WHERE c.org_id = u.org_id AND c.unit_id = u.id AND c.status = 'ساري' LIMIT 1) AS tenant_name
       FROM units u JOIN branches b ON b.id = u.branch_id
      WHERE ${where}
      ORDER BY u.code ASC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const total = await db.first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM units u WHERE ${where}`,
    params,
  );
  return c.json({ rows, page, limit, total: total?.n ?? 0 });
});

app.post("/api/units", requireRole(...WRITE_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const body = await c.req.json().catch(() => null);
  const code = text(body?.code, 20);
  const name = text(body?.name, 120);
  const kind = text(body?.kind, 20);
  const branchId = text(body?.branchId, 40);
  const rent = piastres(body?.rentAmount);
  if (!code || !name || !branchId || !rent) return c.json({ error: "كود الوحدة والاسم والفرع والإيجار مطلوبين" }, 400);
  if (!["سكني", "تجاري", "معدات"].includes(kind)) return c.json({ error: "نوع الوحدة غير صحيح" }, 400);
  const branch = await db.first(`SELECT id FROM branches WHERE org_id = ? AND id = ?`, [user.orgId, branchId]);
  if (!branch) return c.json({ error: "الفرع غير موجود" }, 404);
  const id = crypto.randomUUID();
  try {
    await db.exec(
      `INSERT INTO units (id, org_id, branch_id, code, name, kind, area_m2, rent_amount, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, user.orgId, branchId, code, name, kind, Math.max(0, Number(body?.areaM2) || 0), rent, "متاحة", text(body?.notes, 300)],
    );
  } catch {
    return c.json({ error: "الكود مستخدم بالفعل في نفس الشركة" }, 409);
  }
  await audit(db, user, "create", "unit", id, `${code} — ${name}`);
  return c.json({ id }, 201);
});

app.patch("/api/units/:id", requireRole(...WRITE_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const unit = await db.first<{ id: string; status: string }>(
    `SELECT id, status FROM units WHERE org_id = ? AND id = ?`,
    [user.orgId, id],
  );
  if (!unit) return c.json({ error: "الوحدة غير موجودة" }, 404);
  const status = text(body?.status, 20);
  if (status && !["متاحة", "مؤجرة", "صيانة"].includes(status)) return c.json({ error: "حالة غير صحيحة" }, 400);
  if (status === "متاحة" && unit.status === "مؤجرة") {
    const active = await db.first<{ n: number }>(
      `SELECT COUNT(*) AS n FROM contracts WHERE org_id = ? AND unit_id = ? AND status = 'ساري'`,
      [user.orgId, id],
    );
    if ((active?.n ?? 0) > 0) return c.json({ error: "الوحدة عليها عقد ساري. أنهِ العقد الأول" }, 409);
  }
  const rent = body?.rentAmount === undefined ? null : piastres(body.rentAmount);
  await db.exec(
    `UPDATE units SET
       name = COALESCE(NULLIF(?, ''), name),
       status = COALESCE(NULLIF(?, ''), status),
       rent_amount = COALESCE(?, rent_amount),
       notes = COALESCE(?, notes)
     WHERE org_id = ? AND id = ?`,
    [text(body?.name, 120), status, rent, body?.notes === undefined ? null : text(body.notes, 300), user.orgId, id],
  );
  await audit(db, user, "update", "unit", id, status ? `status=${status}` : "update");
  return c.json({ ok: true });
});

/* ------------------------------------------------------------------ tenants */

app.get("/api/tenants", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const url = new URL(c.req.url);
  const { limit, offset, page } = paging(url);
  const search = text(url.searchParams.get("q"), 60);
  const filters = ["t.org_id = ?"];
  const params: (string | number)[] = [user.orgId];
  if (search) {
    filters.push("(t.name LIKE ? OR t.phone LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  const where = filters.join(" AND ");
  const rows = await db.all(
    `SELECT t.*, (SELECT COUNT(*) FROM contracts c
                   WHERE c.org_id = t.org_id AND c.tenant_id = t.id AND c.status = 'ساري') AS active_contracts
       FROM tenants t WHERE ${where} ORDER BY t.name ASC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const total = await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM tenants t WHERE ${where}`, params);
  return c.json({ rows, page, limit, total: total?.n ?? 0 });
});

app.post("/api/tenants", requireRole(...WRITE_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const body = await c.req.json().catch(() => null);
  const name = text(body?.name, 120);
  if (!name) return c.json({ error: "اسم المستأجر مطلوب" }, 400);
  const id = crypto.randomUUID();
  await db.exec(
    `INSERT INTO tenants (id, org_id, name, phone, national_id, email, notes) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, user.orgId, name, text(body?.phone, 20), text(body?.nationalId, 20), text(body?.email, 120), text(body?.notes, 300)],
  );
  await audit(db, user, "create", "tenant", id, name);
  return c.json({ id }, 201);
});

/* ---------------------------------------------------------------- contracts */

app.get("/api/contracts", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const url = new URL(c.req.url);
  const { limit, offset, page } = paging(url);
  const status = text(url.searchParams.get("status"), 20);
  const filters = ["c.org_id = ?"];
  const params: (string | number)[] = [user.orgId];
  if (status) {
    filters.push("c.status = ?");
    params.push(status);
  }
  const where = filters.join(" AND ");
  const rows = await db.all(
    `SELECT c.*, u.code AS unit_code, u.name AS unit_name, t.name AS tenant_name, t.phone AS tenant_phone,
            (SELECT COALESCE(SUM(p.amount), 0) FROM payments p
              WHERE p.org_id = c.org_id AND p.contract_id = c.id AND p.status = 'مدفوع') AS paid_total,
            (SELECT COALESCE(SUM(p.amount), 0) FROM payments p
              WHERE p.org_id = c.org_id AND p.contract_id = c.id AND p.status = 'مستحق') AS open_total
       FROM contracts c
       JOIN units u ON u.id = c.unit_id
       JOIN tenants t ON t.id = c.tenant_id
      WHERE ${where} ORDER BY c.start_date DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const total = await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM contracts c WHERE ${where}`, params);
  return c.json({ rows, page, limit, total: total?.n ?? 0 });
});

app.post("/api/contracts", requireRole(...WRITE_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const body = await c.req.json().catch(() => null);
  const unitId = text(body?.unitId, 40);
  const tenantId = text(body?.tenantId, 40);
  const startDate = isoDate(body?.startDate);
  const endDate = isoDate(body?.endDate);
  const rent = piastres(body?.rentAmount);
  const cycle = text(body?.billingCycle, 20) || "شهري";
  if (!unitId || !tenantId || !startDate || !endDate || !rent) {
    return c.json({ error: "الوحدة والمستأجر والتواريخ وقيمة الإيجار مطلوبة" }, 400);
  }
  if (endDate < startDate) return c.json({ error: "تاريخ النهاية قبل البداية" }, 400);
  if (!["شهري", "ربع سنوي", "سنوي"].includes(cycle)) return c.json({ error: "دورة تحصيل غير صحيحة" }, 400);

  const unit = await db.first<{ id: string; status: string }>(
    `SELECT id, status FROM units WHERE org_id = ? AND id = ?`,
    [user.orgId, unitId],
  );
  if (!unit) return c.json({ error: "الوحدة غير موجودة" }, 404);
  if (unit.status === "مؤجرة") return c.json({ error: "الوحدة مؤجرة بالفعل" }, 409);
  const tenant = await db.first(`SELECT id FROM tenants WHERE org_id = ? AND id = ?`, [user.orgId, tenantId]);
  if (!tenant) return c.json({ error: "المستأجر غير موجود" }, 404);

  const id = crypto.randomUUID();
  const deposit = piastres(body?.deposit) ?? 0;
  const dates = body?.generateSchedule === false ? [] : scheduleDates(startDate, endDate, cycle);
  const statements = [
    {
      sql: `INSERT INTO contracts (id, org_id, unit_id, tenant_id, start_date, end_date, rent_amount, deposit, billing_cycle, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ساري')`,
      params: [id, user.orgId, unitId, tenantId, startDate, endDate, rent, deposit, cycle],
    },
    { sql: `UPDATE units SET status = 'مؤجرة' WHERE org_id = ? AND id = ?`, params: [user.orgId, unitId] },
    ...dates.map((due) => ({
      sql: `INSERT INTO payments (id, org_id, contract_id, due_date, amount, status)
            VALUES (?, ?, ?, ?, ?, 'مستحق')`,
      params: [crypto.randomUUID(), user.orgId, id, due, rent],
    })),
  ];
  await db.batch(statements);
  await audit(db, user, "create", "contract", id, `${dates.length} دفعة مجدولة`);
  return c.json({ id, scheduledPayments: dates.length }, 201);
});

app.post("/api/contracts/:id/terminate", requireRole(...WRITE_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const id = c.req.param("id");
  const contract = await db.first<{ id: string; unit_id: string; status: string }>(
    `SELECT id, unit_id, status FROM contracts WHERE org_id = ? AND id = ?`,
    [user.orgId, id],
  );
  if (!contract) return c.json({ error: "العقد غير موجود" }, 404);
  if (contract.status !== "ساري") return c.json({ error: "العقد مش ساري" }, 409);
  await db.batch([
    { sql: `UPDATE contracts SET status = 'ملغي' WHERE org_id = ? AND id = ?`, params: [user.orgId, id] },
    { sql: `UPDATE units SET status = 'متاحة' WHERE org_id = ? AND id = ?`, params: [user.orgId, contract.unit_id] },
    {
      sql: `UPDATE payments SET status = 'ملغي' WHERE org_id = ? AND contract_id = ? AND status = 'مستحق'`,
      params: [user.orgId, id],
    },
  ]);
  await audit(db, user, "terminate", "contract", id, "تم إلغاء العقد وإرجاع الوحدة");
  return c.json({ ok: true });
});

/* ----------------------------------------------------------------- payments */

app.get("/api/payments", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const url = new URL(c.req.url);
  const { limit, offset, page } = paging(url);
  const status = text(url.searchParams.get("status"), 20);
  const filters = ["p.org_id = ?"];
  const params: (string | number)[] = [user.orgId];
  if (status === "متأخر") {
    filters.push("p.status = 'مستحق' AND p.due_date < ?");
    params.push(today());
  } else if (status) {
    filters.push("p.status = ?");
    params.push(status);
  }
  const where = filters.join(" AND ");
  const rows = await db.all(
    `SELECT p.*, u.code AS unit_code, t.name AS tenant_name,
            CASE WHEN p.status = 'مستحق' AND p.due_date < ? THEN 'متأخر' ELSE p.status END AS effective_status
       FROM payments p
       JOIN contracts c ON c.id = p.contract_id
       JOIN units u ON u.id = c.unit_id
       JOIN tenants t ON t.id = c.tenant_id
      WHERE ${where} ORDER BY p.due_date DESC LIMIT ? OFFSET ?`,
    [today(), ...params, limit, offset],
  );
  const total = await db.first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM payments p WHERE ${where}`,
    params,
  );
  return c.json({ rows, page, limit, total: total?.n ?? 0 });
});

app.post("/api/payments", requireRole(...MONEY_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const body = await c.req.json().catch(() => null);
  const contractId = text(body?.contractId, 40);
  const dueDate = isoDate(body?.dueDate);
  const amount = piastres(body?.amount);
  if (!contractId || !dueDate || !amount) return c.json({ error: "العقد والتاريخ والمبلغ مطلوبين" }, 400);
  const contract = await db.first(`SELECT id FROM contracts WHERE org_id = ? AND id = ?`, [user.orgId, contractId]);
  if (!contract) return c.json({ error: "العقد غير موجود" }, 404);
  const id = crypto.randomUUID();
  await db.exec(
    `INSERT INTO payments (id, org_id, contract_id, due_date, amount, status, note) VALUES (?, ?, ?, ?, ?, 'مستحق', ?)`,
    [id, user.orgId, contractId, dueDate, amount, text(body?.note, 200)],
  );
  await audit(db, user, "create", "payment", id, `${(amount / 100).toFixed(2)} EGP`);
  return c.json({ id }, 201);
});

app.post("/api/payments/:id/pay", requireRole(...MONEY_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const method = text(body?.method, 20) || "نقدي";
  const paidAt = isoDate(body?.paidAt) ?? today();
  if (!["نقدي", "تحويل بنكي", "شيك", "محفظة إلكترونية"].includes(method)) {
    return c.json({ error: "طريقة الدفع غير صحيحة" }, 400);
  }
  const payment = await db.first<{ id: string; status: string }>(
    `SELECT id, status FROM payments WHERE org_id = ? AND id = ?`,
    [user.orgId, id],
  );
  if (!payment) return c.json({ error: "الدفعة غير موجودة" }, 404);
  if (payment.status === "مدفوع") return c.json({ error: "الدفعة مسجلة بالفعل" }, 409);
  await db.exec(
    `UPDATE payments SET status = 'مدفوع', paid_at = ?, method = ? WHERE org_id = ? AND id = ?`,
    [paidAt, method, user.orgId, id],
  );
  await audit(db, user, "pay", "payment", id, `${method} — ${paidAt}`);
  return c.json({ ok: true });
});

/* ----------------------------------------------------------------- expenses */

app.get("/api/expenses", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const url = new URL(c.req.url);
  const { limit, offset, page } = paging(url);
  const rows = await db.all(
    `SELECT e.*, b.name AS branch_name FROM expenses e JOIN branches b ON b.id = e.branch_id
      WHERE e.org_id = ? ORDER BY e.spent_on DESC LIMIT ? OFFSET ?`,
    [user.orgId, limit, offset],
  );
  const total = await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM expenses WHERE org_id = ?`, [
    user.orgId,
  ]);
  return c.json({ rows, page, limit, total: total?.n ?? 0 });
});

app.post("/api/expenses", requireRole(...MONEY_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const body = await c.req.json().catch(() => null);
  const branchId = text(body?.branchId, 40);
  const category = text(body?.category, 60);
  const amount = piastres(body?.amount);
  const spentOn = isoDate(body?.spentOn) ?? today();
  if (!branchId || !category || !amount) return c.json({ error: "الفرع والبند والمبلغ مطلوبين" }, 400);
  const branch = await db.first(`SELECT id FROM branches WHERE org_id = ? AND id = ?`, [user.orgId, branchId]);
  if (!branch) return c.json({ error: "الفرع غير موجود" }, 404);
  const id = crypto.randomUUID();
  await db.exec(
    `INSERT INTO expenses (id, org_id, branch_id, category, amount, spent_on, note) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, user.orgId, branchId, category, amount, spentOn, text(body?.note, 200)],
  );
  await audit(db, user, "create", "expense", id, `${category} — ${(amount / 100).toFixed(2)} EGP`);
  return c.json({ id }, 201);
});

app.delete("/api/expenses/:id", requireRole(...MONEY_OPERATIONS), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const id = c.req.param("id");
  const expense = await db.first<{ id: string }>(`SELECT id FROM expenses WHERE org_id = ? AND id = ?`, [
    user.orgId,
    id,
  ]);
  if (!expense) return c.json({ error: "المصروف غير موجود" }, 404);
  await db.exec(`DELETE FROM expenses WHERE org_id = ? AND id = ?`, [user.orgId, id]);
  await audit(db, user, "delete", "expense", id, "");
  return c.json({ ok: true });
});

/* ------------------------------------------------------------------ reports */

app.get("/api/reports/collections", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const rows = await db.all<{ month: string; due: number; collected: number }>(
    `SELECT strftime('%Y-%m', due_date) AS month,
            COALESCE(SUM(CASE WHEN status != 'ملغي' THEN amount END), 0) AS due,
            COALESCE(SUM(CASE WHEN status = 'مدفوع' THEN amount END), 0) AS collected
       FROM payments
      WHERE org_id = ? AND due_date >= date('now','start of month','-5 months')
        AND due_date < date('now','start of month','+1 month')
      GROUP BY month ORDER BY month ASC`,
    [user.orgId],
  );
  const byBranch = await db.all<{ branch: string; collected: number; expenses: number }>(
    `SELECT b.name AS branch,
            (SELECT COALESCE(SUM(p.amount), 0) FROM payments p
               JOIN contracts c ON c.id = p.contract_id JOIN units u ON u.id = c.unit_id
              WHERE p.org_id = b.org_id AND u.branch_id = b.id AND p.status = 'مدفوع') AS collected,
            (SELECT COALESCE(SUM(e.amount), 0) FROM expenses e
              WHERE e.org_id = b.org_id AND e.branch_id = b.id) AS expenses
       FROM branches b WHERE b.org_id = ? ORDER BY b.name`,
    [user.orgId],
  );
  return c.json({ rows, byBranch });
});

/* -------------------------------------------------------------------- audit */

app.get("/api/audit", async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const url = new URL(c.req.url);
  const { limit, offset, page } = paging(url);
  const rows = await db.all(
    `SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.org_id = ? ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    [user.orgId, limit, offset],
  );
  const total = await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log WHERE org_id = ?`, [
    user.orgId,
  ]);
  return c.json({ rows, page, limit, total: total?.n ?? 0 });
});

/* -------------------------------------------------------------------- users */

app.get("/api/users", requireRole("owner"), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const rows = await db.all(
    `SELECT id, name, email, role, is_active, created_at FROM users WHERE org_id = ? ORDER BY created_at`,
    [user.orgId],
  );
  return c.json({ rows });
});

app.post("/api/users", requireRole("owner"), async (c) => {
  const user = c.get("user");
  const db = c.get("db") as Db;
  const body = await c.req.json().catch(() => null);
  const name = text(body?.name, 120);
  const email = text(body?.email, 120).toLowerCase();
  const password = typeof body?.password === "string" ? body.password : "";
  const role = text(body?.role, 20);
  if (!name || !email || password.length < 8) return c.json({ error: "الاسم والبريد وكلمة مرور ٨ حروف على الأقل" }, 400);
  if (!["manager", "accountant", "viewer"].includes(role)) return c.json({ error: "الدور غير صحيح" }, 400);
  const id = crypto.randomUUID();
  try {
    await db.exec(
      `INSERT INTO users (id, org_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)`,
      [id, user.orgId, name, email, await hashPassword(password), role],
    );
  } catch {
    return c.json({ error: "البريد مستخدم بالفعل" }, 409);
  }
  await audit(db, user, "create", "user", id, `${email} (${role})`);
  return c.json({ id }, 201);
});

/* ------------------------------------------------------------------- errors */

app.onError((error, c) => {
  console.error(error);
  return c.json({ error: "حصل خطأ غير متوقع" }, 500);
});

app.notFound((c) => c.json({ error: "غير موجود" }, 404));

export default app;
