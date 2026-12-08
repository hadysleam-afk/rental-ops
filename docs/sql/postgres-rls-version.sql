-- Rental Ops — schema v1 (PostgreSQL / Neon)
-- Money is stored as INTEGER piastres (1 EGP = 100). No floats for money.
-- Every customer table carries org_id and has row level security enabled.

CREATE TABLE IF NOT EXISTS orgs (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS branches (
  id         text PRIMARY KEY,
  org_id     text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name       text NOT NULL,
  city       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS users (
  id            text PRIMARY KEY,
  org_id        text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('owner', 'manager', 'accountant', 'viewer')),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL,
  ip         text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS login_attempts (
  email        text NOT NULL,
  ip           text NOT NULL DEFAULT '',
  count        integer NOT NULL DEFAULT 0,
  first_at     bigint NOT NULL,
  locked_until bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (email, ip)
);

CREATE TABLE IF NOT EXISTS units (
  id          text PRIMARY KEY,
  org_id      text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  branch_id   text NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  code        text NOT NULL,
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('سكني', 'تجاري', 'معدات')),
  area_m2     integer NOT NULL DEFAULT 0 CHECK (area_m2 >= 0),
  rent_amount integer NOT NULL CHECK (rent_amount >= 0),
  status      text NOT NULL DEFAULT 'متاحة' CHECK (status IN ('متاحة', 'مؤجرة', 'صيانة')),
  notes       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS tenants (
  id          text PRIMARY KEY,
  org_id      text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name        text NOT NULL,
  phone       text NOT NULL DEFAULT '',
  national_id text NOT NULL DEFAULT '',
  email       text NOT NULL DEFAULT '',
  notes       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contracts (
  id            text PRIMARY KEY,
  org_id        text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  unit_id       text NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  rent_amount   integer NOT NULL CHECK (rent_amount >= 0),
  deposit       integer NOT NULL DEFAULT 0 CHECK (deposit >= 0),
  billing_cycle text NOT NULL DEFAULT 'شهري' CHECK (billing_cycle IN ('شهري', 'ربع سنوي', 'سنوي')),
  status        text NOT NULL DEFAULT 'ساري' CHECK (status IN ('ساري', 'منتهي', 'ملغي')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS payments (
  id          text PRIMARY KEY,
  org_id      text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  contract_id text NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  due_date    date NOT NULL,
  amount      integer NOT NULL CHECK (amount > 0),
  paid_at     date,
  method      text CHECK (method IN ('نقدي', 'تحويل بنكي', 'شيك', 'محفظة إلكترونية')),
  status      text NOT NULL DEFAULT 'مستحق' CHECK (status IN ('مستحق', 'مدفوع', 'ملغي')),
  note        text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'مدفوع') = (paid_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS expenses (
  id         text PRIMARY KEY,
  org_id     text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  branch_id  text NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  category   text NOT NULL,
  amount     integer NOT NULL CHECK (amount > 0),
  spent_on   date NOT NULL,
  note       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         text PRIMARY KEY,
  org_id     text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id    text NOT NULL,
  action     text NOT NULL,
  entity     text NOT NULL,
  entity_id  text NOT NULL DEFAULT '',
  details    text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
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

-- ---------------------------------------------------------------------------
-- Row level security.
-- The Worker never queries customer tables as the database owner: it switches
-- to the rental_app role inside a transaction and sets app.org_id for that
-- transaction only. A query that forgets the setting returns zero rows instead
-- of another company's data.
-- ---------------------------------------------------------------------------

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rental_app') THEN
    CREATE ROLE rental_app NOLOGIN;
  END IF;
END $$;

DO $$
DECLARE
  owner_name text := current_user;
BEGIN
  EXECUTE format('GRANT rental_app TO %I', owner_name);
END $$;

ALTER TABLE orgs       ENABLE ROW LEVEL SECURITY;
ALTER TABLE branches   ENABLE ROW LEVEL SECURITY;
ALTER TABLE users      ENABLE ROW LEVEL SECURITY;
ALTER TABLE units      ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants    ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts  ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments   ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses   ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS orgs_tenant ON orgs;
CREATE POLICY orgs_tenant ON orgs
  USING (id = current_setting('app.org_id', true));

DROP POLICY IF EXISTS branches_tenant ON branches;
CREATE POLICY branches_tenant ON branches
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));

DROP POLICY IF EXISTS users_tenant ON users;
CREATE POLICY users_tenant ON users
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));

DROP POLICY IF EXISTS units_tenant ON units;
CREATE POLICY units_tenant ON units
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));

DROP POLICY IF EXISTS tenants_tenant ON tenants;
CREATE POLICY tenants_tenant ON tenants
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));

DROP POLICY IF EXISTS contracts_tenant ON contracts;
CREATE POLICY contracts_tenant ON contracts
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));

DROP POLICY IF EXISTS payments_tenant ON payments;
CREATE POLICY payments_tenant ON payments
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));

DROP POLICY IF EXISTS expenses_tenant ON expenses;
CREATE POLICY expenses_tenant ON expenses
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));

DROP POLICY IF EXISTS audit_tenant ON audit_log;
CREATE POLICY audit_tenant ON audit_log
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));

GRANT SELECT ON orgs TO rental_app;
GRANT SELECT, INSERT, UPDATE ON users TO rental_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON branches TO rental_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON units TO rental_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants TO rental_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON contracts TO rental_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON payments TO rental_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON expenses TO rental_app;
GRANT SELECT, INSERT ON audit_log TO rental_app;
