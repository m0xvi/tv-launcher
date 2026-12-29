-- LABORATORY ONLY. Not a migration; never run on the server.
-- Caller must use a verified synthetic/isolated schema with foreign_keys enabled
-- and own the transaction. Unknown triggers, references and future schema changes
-- require separate preflight, review and rollback testing before any deployment.
CREATE TABLE designer_lab_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX designer_lab_sessions_user ON designer_lab_sessions(user_id);
CREATE INDEX designer_lab_sessions_property ON designer_lab_sessions(property_id);

-- Invalidating rows, rather than only checking current state, prevents revival
-- if the account, role, membership or hotel are later restored.
CREATE TRIGGER designer_lab_membership_insert AFTER INSERT ON property_memberships BEGIN
  DELETE FROM designer_lab_sessions WHERE user_id = NEW.user_id;
END;
CREATE TRIGGER designer_lab_membership_delete AFTER DELETE ON property_memberships BEGIN
  DELETE FROM designer_lab_sessions WHERE user_id = OLD.user_id;
END;
CREATE TRIGGER designer_lab_membership_update AFTER UPDATE ON property_memberships BEGIN
  DELETE FROM designer_lab_sessions WHERE user_id = OLD.user_id OR user_id = NEW.user_id;
END;
CREATE TRIGGER designer_lab_user_update AFTER UPDATE OF role, role_id, property_id, is_active, password_hash, email ON users BEGIN
  DELETE FROM designer_lab_sessions WHERE user_id = OLD.id;
END;
CREATE TRIGGER designer_lab_role_update AFTER UPDATE ON roles BEGIN
  DELETE FROM designer_lab_sessions WHERE user_id IN (SELECT id FROM users WHERE role_id = OLD.id OR role_id = NEW.id);
END;
CREATE TRIGGER designer_lab_property_archive AFTER UPDATE OF archived_at ON properties BEGIN
  DELETE FROM designer_lab_sessions WHERE property_id = OLD.id;
END;
