-- 0003 — the login throttle counts per caller, not per account.
--
-- 0001 shipped login_attempts with `email` as the primary key, so five wrong
-- passwords locked that address for everybody. On a public demo, where the demo
-- emails are known, any visitor could keep the owner account shut by sending
-- five wrong passwords every quarter of an hour. The row is now keyed by
-- (email, ip): a failed guess only slows down the caller who made it.
--
-- Dropping the old table loses nothing worth keeping: it holds throttle state
-- only, and the rows in it are exactly the stale locks this migration clears.
-- No customer data lives here. The statement is safe to run on every boot.

DROP TABLE IF EXISTS login_attempts;

CREATE TABLE IF NOT EXISTS login_attempts (
  email        TEXT NOT NULL,
  ip           TEXT NOT NULL DEFAULT '',
  count        INTEGER NOT NULL DEFAULT 0,
  first_at     INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (email, ip)
);
