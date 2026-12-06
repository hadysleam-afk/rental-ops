/**
 * Node entry point — for Render or any Node host.
 *
 * The API itself (src/server/index.ts) is unchanged: it is the same Hono app
 * that runs on Cloudflare Workers. This file gives it what the platform would
 * have given it there:
 *   - a D1-compatible database (scripts/local-db.mjs over node:sqlite),
 *   - the built SPA served from dist/client with an index.html fallback,
 *   - the port from the environment.
 *
 * Data lives in a SQLite file (DB_FILE, default ./data/rental-ops.db) and is
 * seeded with synthetic demo data when it is empty, so a fresh deploy always
 * starts with something to look at.
 */
import { serve } from "@hono/node-server";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { createLocalD1 } from "./scripts/local-db.mjs";

const DB_FILE = process.env.DB_FILE ?? "./data/rental-ops.db";
const PORT = Number(process.env.PORT ?? 8787);
const CLIENT_DIR = "./dist/client";

mkdirSync(dirname(DB_FILE), { recursive: true });

const fresh = !existsSync(DB_FILE);
const db = createLocalD1({ file: DB_FILE, apply: fresh });
if (!fresh) {
  // Schema is idempotent (CREATE TABLE IF NOT EXISTS); seed data is not.
  db.exec(readFileSync("./migrations/0001_init.sql", "utf8"));
}
db.exec("PRAGMA journal_mode = WAL");

const orgs = await db.prepare("SELECT COUNT(*) AS n FROM orgs").first();
if (!orgs || orgs.n === 0) {
  db.exec(readFileSync("./migrations/0002_seed.sql", "utf8"));
  console.log("seeded synthetic demo data into", DB_FILE);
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

serve({
  port: PORT,
  fetch: async (request) => {
    const url = new URL(request.url);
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
