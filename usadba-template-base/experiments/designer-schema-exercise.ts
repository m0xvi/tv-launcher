import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { inspectDesignerSchema, type SchemaPreflightResult } from './designer-schema-preflight.js';

type Failure = 'transaction_in_progress' | 'lock_failed' | 'preflight' | 'exercise_failed' | 'rollback_failed' | 'verification_failed';
export type ExerciseResult = { ok: true; committed: false } | { ok: false; reason: Failure; preflightReason?: Exclude<SchemaPreflightResult, { ok: true }>['reason'] };
const candidateFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'designer-role-schema-candidate.sql');

function snapshot(db: DatabaseSync) {
  return {
    schema: db.prepare("SELECT type, name, tbl_name, sql FROM main.sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name").all(),
    roles: db.prepare('SELECT * FROM roles ORDER BY id').all(),
    users: db.prepare('SELECT * FROM users ORDER BY id').all(),
    memberships: db.prepare('SELECT * FROM property_memberships ORDER BY id').all(),
  };
}
function dataOnly(db: DatabaseSync) {
  const { roles, users, memberships } = snapshot(db);
  return { roles, users, memberships };
}
function healthy(db: DatabaseSync): boolean {
  const rows = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
  return rows.length === 1 && rows[0].integrity_check === 'ok' && !db.prepare('PRAGMA foreign_key_check').get();
}

/** Laboratory-only, on a synthetic or explicitly authorized detached copy.
 * Owns BEGIN IMMEDIATE and ALWAYS rolls back. Never returns records or errors.
 * This is not a deployment migration, backup, or post-commit downgrade. */
export function exerciseDesignerSchema(db: DatabaseSync, migrationsDir: string): ExerciseResult {
  if (db.isTransaction) return { ok: false, reason: 'transaction_in_progress' };
  try { db.exec('BEGIN IMMEDIATE'); }
  catch { return { ok: false, reason: 'lock_failed' }; }
  let result: ExerciseResult = { ok: false, reason: 'exercise_failed' };
  let before: ReturnType<typeof snapshot> | undefined;
  try {
    const preflight = inspectDesignerSchema(db, migrationsDir);
    if (!preflight.ok) result = { ok: false, reason: 'preflight', preflightReason: preflight.reason };
    else {
      before = snapshot(db);
      const { roles, users, memberships } = before;
      db.exec(fs.readFileSync(candidateFile, 'utf8'));
      if (!isDeepStrictEqual(dataOnly(db), { roles, users, memberships }) || !healthy(db)) result = { ok: false, reason: 'verification_failed' };
      else result = { ok: true, committed: false };
    }
  } catch { result = { ok: false, reason: 'exercise_failed' }; }
  try {
    if (!db.isTransaction) return { ok: false, reason: 'rollback_failed' };
    db.exec('ROLLBACK');
  } catch { return { ok: false, reason: 'rollback_failed' }; }
  try {
    if (before && (!isDeepStrictEqual(snapshot(db), before) || !healthy(db))) return { ok: false, reason: 'verification_failed' };
  } catch { return { ok: false, reason: 'verification_failed' }; }
  return result;
}
