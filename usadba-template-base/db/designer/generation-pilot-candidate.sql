-- SYNTHETIC LAB ONLY. Not a production migration or restoration procedure.
-- Requires designer-session-schema-candidate.sql, foreign_keys=ON, and a caller-owned transaction.
CREATE TABLE designer_lab_session_generations (
  token_hash TEXT PRIMARY KEY REFERENCES designer_lab_sessions(token_hash) ON DELETE CASCADE,
  generation TEXT NOT NULL
);
