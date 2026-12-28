-- LABORATORY CANDIDATE ONLY: never place in db/migrations or run on a server.
-- Caller must provide a transaction and foreign_keys=ON. This experiment assumes
-- exactly the stock 001-010 schema: extra columns, indexes, triggers, views or
-- inbound foreign keys are NOT preserved. A production migration needs a schema
-- preflight that fails closed, a verified backup and a separately tested rollback.
-- Existing memberships are copied before their parent tables are dropped, so
-- ON DELETE CASCADE cannot silently destroy them. No account or role row is made.
CREATE TEMP TABLE experiment_roles AS SELECT * FROM roles;
CREATE TEMP TABLE experiment_users AS SELECT * FROM users;
CREATE TEMP TABLE experiment_memberships AS SELECT * FROM property_memberships;

DROP TABLE property_memberships;
DROP TABLE users;
DROP TABLE roles;

CREATE TABLE roles (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE NOT NULL CHECK (name IN ('super_admin', 'manager', 'receptionist', 'designer')),
  permissions_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'manager', 'receptionist', 'designer')),
  role_id TEXT REFERENCES roles(id),
  property_id TEXT,
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE property_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id),
  created_at TEXT NOT NULL,
  UNIQUE (user_id, property_id)
);
INSERT INTO roles SELECT * FROM experiment_roles;
INSERT INTO users SELECT * FROM experiment_users;
INSERT INTO property_memberships SELECT * FROM experiment_memberships;
DROP TABLE experiment_memberships;
DROP TABLE experiment_users;
DROP TABLE experiment_roles;
