-- Rental Ops — schema v1 (SQLite / Cloudflare D1)
-- Money is stored as INTEGER piastres (1 EGP = 100). No floats for money.
-- Every customer table carries org_id; isolation is enforced in the API layer
-- (see src/server/db.ts) and proven by the test suite.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS orgs (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS branches (
  id         TEXT PRIMARY KEY,
  org_id     TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  city       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'accountant', 'viewer')),
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Sessions store only the SHA-256 of the cookie value: a database leak cannot
-- be replayed as a login.
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip         TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT ''
);

-- Login throttle: one row per (email, caller address). Keyed by address as well
-- as email so a visitor cannot lock an account for everybody (the demo's email
-- addresses are public). See migrations/0003 for databases created before this.
CREATE TABLE IF NOT EXISTS login_attempts (
  email        TEXT NOT NULL,
  ip           TEXT NOT NULL DEFAULT '',
  count        INTEGER NOT NULL DEFAULT 0,
  first_at     INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (email, ip)
);

CREATE TABLE IF NOT EXISTS units (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  branch_id   TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('سكني', 'تجاري', 'معدات')),
  area_m2     INTEGER NOT NULL DEFAULT 0 CHECK (area_m2 >= 0),
  rent_amount INTEGER NOT NULL CHECK (rent_amount >= 0),
  status      TEXT NOT NULL DEFAULT 'متاحة' CHECK (status IN ('متاحة', 'مؤجرة', 'صيانة')),
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS tenants (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL DEFAULT '',
  national_id TEXT NOT NULL DEFAULT '',
  email       TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS contracts (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  unit_id       TEXT NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  start_date    TEXT NOT NULL,
  end_date      TEXT NOT NULL,
  rent_amount   INTEGER NOT NULL CHECK (rent_amount >= 0),
  deposit       INTEGER NOT NULL DEFAULT 0 CHECK (deposit >= 0),
  billing_cycle TEXT NOT NULL DEFAULT 'شهري' CHECK (billing_cycle IN ('شهري', 'ربع سنوي', 'سنوي')),
  status        TEXT NOT NULL DEFAULT 'ساري' CHECK (status IN ('ساري', 'منتهي', 'ملغي')),
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS payments (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  due_date    TEXT NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  paid_at     TEXT,
  method      TEXT CHECK (method IN ('نقدي', 'تحويل بنكي', 'شيك', 'محفظة إلكترونية')),
  status      TEXT NOT NULL DEFAULT 'مستحق' CHECK (status IN ('مستحق', 'مدفوع', 'ملغي')),
  note        TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- a payment is either paid and dated, or open and undated: never both, never neither
  CHECK ((status = 'مدفوع') = (paid_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS expenses (
  id         TEXT PRIMARY KEY,
  org_id     TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  branch_id  TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  category   TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  spent_on   TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         TEXT PRIMARY KEY,
  org_id     TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL DEFAULT '',
  details    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_branches_org ON branches (org_id);
CREATE INDEX IF NOT EXISTS idx_users_org ON users (org_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_units_org_status ON units (org_id, status);
CREATE INDEX IF NOT EXISTS idx_units_branch ON units (org_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_tenants_org ON tenants (org_id, name);
CREATE INDEX IF NOT EXISTS idx_contracts_org_status ON contracts (org_id, status);
CREATE INDEX IF NOT EXISTS idx_contracts_unit ON contracts (org_id, unit_id);
CREATE INDEX IF NOT EXISTS idx_payments_org_due ON payments (org_id, due_date);
CREATE INDEX IF NOT EXISTS idx_payments_contract ON payments (org_id, contract_id);
CREATE INDEX IF NOT EXISTS idx_expenses_org_date ON expenses (org_id, spent_on);
CREATE INDEX IF NOT EXISTS idx_audit_org_time ON audit_log (org_id, created_at);
