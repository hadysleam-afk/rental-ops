/**
 * Node entry point — for Render or any Node host.
 *
 * The API itself (src/server/index.ts) is unchanged: it is the same Hono app
 * that runs on Cloudflare Workers. This file gives it what the platform would
 * have given it there:
 *   - a D1-compatible database (scripts/local-db.mjs over node:sqlite),
 *   - the built SPA served from dist/client with an index.html fallback,
 *   - POST /api/demo/reset, which restores the synthetic demo data in place
 *     (see scripts/demo-reset.mjs),
 *   - the port from the environment.
 *
 * Data lives in a SQLite file (DB_FILE, default ./data/rental-ops.db) and is
 * seeded with synthetic demo data on every boot, idempotently, so a fresh
 * deploy starts with something to look at and a database that lost rows (the
 * free plan sleeps, and its disk does not always come back whole) repairs
 * itself instead of staying half-seeded.
 */
import { serve } from "@hono/node-server";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { verifyPassword } from "./.tmp/auth.mjs";
import { createLocalD1 } from "./scripts/local-db.mjs";
import { resetDemoData } from "./scripts/demo-reset.mjs";
import { seedDemoData } from "./scripts/seed.mjs";

const DB_FILE = process.env.DB_FILE ?? "./data/rental-ops.db";
const PORT = Number(process.env.PORT ?? 8787);
const CLIENT_DIR = "./dist/client";

/**
 * Schema migrations, applied on every boot.
 *
 * Every file here is idempotent (CREATE TABLE IF NOT EXISTS, DROP ... IF EXISTS),
 * so an existing database picks up the current shape and a fresh one is built
 * from scratch. The seed file is not idempotent and is applied through
 * scripts/seed.mjs below instead.
 */
const SCHEMA_FILES = ["./migrations/0001_init.sql", "./migrations/0003_login_attempts_per_ip.sql"];

mkdirSync(dirname(DB_FILE), { recursive: true });

const fresh = !existsSync(DB_FILE);
const db = createLocalD1({ file: DB_FILE, apply: fresh });
for (const path of SCHEMA_FILES) db.exec(readFileSync(path, "utf8"));
db.exec("PRAGMA journal_mode = WAL");

// Runs on every boot: existing rows are kept untouched, missing rows are
// filled in (see scripts/seed.mjs). Logged either way so the deploy logs show
// what the database actually holds.
const seed = await seedDemoData(db, "./migrations/0002_seed.sql");
console.log(
  `demo data in ${DB_FILE}:`,
  JSON.stringify(seed.counts),
  seed.empty.length ? `(EMPTY: ${seed.empty.join(", ")})` : "(all core tables filled)",
);

/**
 * Optional presenter account.
 *
 * The demo's own owner login is printed in the README, so it is public. When
 * the host supplies PRESENTER_EMAIL and PRESENTER_PASSWORD_HASH (a PBKDF2
 * string in the same format auth.ts writes), that account is created or
 * refreshed as an owner on every boot — which also means it survives a restart
 * on hosts with an ephemeral disk. Both values live only in the host's
 * environment: the repository and its docs never carry a real credential.
 */
const PRESENTER_EMAIL = (process.env.PRESENTER_EMAIL ?? "").trim().toLowerCase();
const PRESENTER_HASH = (process.env.PRESENTER_PASSWORD_HASH ?? "").trim();
if (PRESENTER_EMAIL && PRESENTER_HASH) {
  const org = await db.prepare("SELECT id FROM orgs ORDER BY created_at, id LIMIT 1").first();
  if (!org) {
    console.warn("presenter account skipped: no organisation to attach it to");
  } else {
    const existing = await db
      .prepare("SELECT id FROM users WHERE email = ?")
      .bind(PRESENTER_EMAIL)
      .first();
    if (existing) {
      await db
        .prepare("UPDATE users SET org_id = ?, password_hash = ?, role = 'owner', is_active = 1 WHERE email = ?")
        .bind(org.id, PRESENTER_HASH, PRESENTER_EMAIL)
        .run();
    } else {
      await db
        .prepare("INSERT INTO users (id, org_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?, 'owner')")
        .bind(crypto.randomUUID(), org.id, "Presenter", PRESENTER_EMAIL, PRESENTER_HASH)
        .run();
    }
    console.log("presenter owner account ready:", PRESENTER_EMAIL);
  }
}

const { default: app } = await import("./.tmp/server.mjs");
const env = { DB: db };

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
  // HTTPS only for a year, subdomains included. Harmless on http: browsers
  // ignore HSTS received over a plain connection.
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

function sendFile(path, status = 200) {
  const body = readFileSync(path);
  return new Response(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "content-type": MIME[extname(path)] ?? "application/octet-stream",
      // hashed asset filenames can be cached hard, index.html never
      "cache-control": path.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    },
  });
}

/* --------------------------------------------------------------- demo reset */

const RESET_PATH = "/api/demo/reset";
const RESET_MAX_ATTEMPTS = 5;
const RESET_WINDOW_MS = 10 * 60 * 1000;
const resetAttempts = new Map();

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** In-memory throttle: the reset needs a real password; this only slows guessing. */
function resetThrottled(ip) {
  const now = Date.now();
  const entry = resetAttempts.get(ip);
  if (!entry || now - entry.firstAt > RESET_WINDOW_MS) {
    resetAttempts.set(ip, { count: 1, firstAt: now });
    return false;
  }
  entry.count += 1;
  return entry.count > RESET_MAX_ATTEMPTS;
}

/**
 * POST /api/demo/reset  { "email": "...", "password": "..." }
 *
 * Puts the synthetic demo data back without a redeploy. The login form is
 * unchanged and no new secret is introduced: it takes the password of an active
 * owner account, so the read-only viewer login that visitors get cannot reset
 * anything. Sessions are cleared with the data, so the caller signs in again
 * afterwards.
 */
async function handleDemoReset(request) {
  const ip = (request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "")
    .split(",")[0]
    .trim();
  if (resetThrottled(ip)) return json({ error: "محاولات كتير. جرّب تاني بعد شوية" }, 429);

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password) return json({ error: "البريد وكلمة المرور مطلوبان" }, 400);

  const user = await db
    .prepare("SELECT id, org_id, password_hash, role, is_active FROM users WHERE email = ?")
    .bind(email)
    .first();
  const matches = user ? await verifyPassword(password, user.password_hash) : false;
  if (!user || !matches || user.role !== "owner" || !Number(user.is_active)) {
    return json({ error: "البريد أو كلمة المرور غير صحيحة" }, 401);
  }

  const result = await resetDemoData(db, { schemaPaths: SCHEMA_FILES });
  await db
    .prepare(
      "INSERT INTO audit_log (id, org_id, user_id, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(crypto.randomUUID(), user.org_id, user.id, "reset", "demo", "", `demo data restored by ${email}`)
    .run();
  console.log(`demo reset by ${email}:`, JSON.stringify(result.counts));
  return json({ ok: true, counts: result.counts, restored: result.restored });
}

serve({
  port: PORT,
  fetch: async (request) => {
    const url = new URL(request.url);
    if (url.pathname === RESET_PATH) {
      if (request.method !== "POST") return json({ error: "غير موجود" }, 405);
      return handleDemoReset(request);
    }
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return app.fetch(request, env);
    }
    const requested = normalize(join(CLIENT_DIR, decodeURIComponent(url.pathname)));
    if (requested.startsWith(normalize(CLIENT_DIR)) && existsSync(requested) && statSync(requested).isFile()) {
      return sendFile(requested);
    }
    // SPA fallback: every unknown path renders the app, which routes client side.
    return sendFile(join(CLIENT_DIR, "index.html"));
  },
});

console.log(`rental-ops listening on http://localhost:${PORT}`);
