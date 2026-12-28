-- SYNTHETIC LAB ONLY. This is not a production migration or restore procedure.
-- Install only in an independently created laboratory control database.
CREATE TABLE designer_recovery_control (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  generation TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('ready', 'blocked', 'restored', 'reviewed')),
  operation TEXT
);
CREATE TABLE designer_recovery_generations (
  generation TEXT PRIMARY KEY
);
CREATE TABLE designer_recovery_operations (
  operation TEXT PRIMARY KEY,
  generation TEXT NOT NULL UNIQUE
);
