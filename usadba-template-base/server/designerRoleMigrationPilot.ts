import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { DESIGNER_LAB_MIGRATIONS, inspectDesignerSchema, type SchemaPreflightResult } from './designerSchemaPreflight.js';

// Pilot candidate only: not called by getDb(), createApp(), or any CLI.
// The caller's assertions do not prove isolation, backup, or service shutdown.
// Never run on live data until rollback, access controls and rollout are reviewed.
type Reason = 'disabled' | 'copy_confirmation_required' | 'transaction_in_progress' | 'lock_failed' | 'preflight' | 'migration_failed' | 'verification_failed' | 'rollback_failed';
export type DesignerMigrationResult = { ok: true; committed: true } | { ok: false; reason: Reason; preflightReason?: Exclude<SchemaPreflightResult, {ok: true}>['reason'] };
const here = path.dirname(fileURLToPath(import.meta.url));
const candidate = path.resolve(here, '../db/designer/role-pilot-candidate.sql');
const markerSql = `CREATE TABLE designer_role_pilot_version (version INTEGER NOT NULL CHECK(version = 1)); INSERT INTO designer_role_pilot_version VALUES (1);`;
const schemaQuery = "SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type,name";

function rows(db: DatabaseSync) {
  return {
    roles: db.prepare('SELECT * FROM roles ORDER BY id').all(),
    users: db.prepare('SELECT * FROM users ORDER BY id').all(),
    memberships: db.prepare('SELECT * FROM property_memberships ORDER BY id').all(),
  };
}
function expectedSchema(migrationsDir: string, sql: string) {
  const expected = new DatabaseSync(':memory:');
  try {
    expected.exec('PRAGMA foreign_keys=ON');
    expected.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
    for (const name of DESIGNER_LAB_MIGRATIONS) expected.exec(fs.readFileSync(path.join(migrationsDir, name), 'utf8'));
    expected.exec('BEGIN IMMEDIATE'); expected.exec(sql); expected.exec(markerSql); expected.exec('COMMIT');
    return expected.prepare(schemaQuery).all();
  } finally { expected.close(); }
}

/** Disabled unless explicitly selected; intended only for disposable isolated copies.
 * No accounts, routes, session tables, backup or downgrade are created. */
export function applyDesignerRolePilot(db: DatabaseSync, migrationsDir: string, options: { enabled?: boolean; isolatedCopyConfirmed?: boolean } = {}): DesignerMigrationResult {
  if (options.enabled !== true) return { ok: false, reason: 'disabled' };
  if (options.isolatedCopyConfirmed !== true) return { ok: false, reason: 'copy_confirmation_required' };
  if (db.isTransaction) return { ok: false, reason: 'transaction_in_progress' };
  try { db.exec('BEGIN IMMEDIATE'); } catch { return { ok: false, reason: 'lock_failed' }; }
  let failure: Exclude<DesignerMigrationResult, { ok: true }> = { ok: false, reason: 'migration_failed' };
  try {
    const preflight = inspectDesignerSchema(db, migrationsDir);
    if (!preflight.ok) failure = { ok: false, reason: 'preflight', preflightReason: preflight.reason };
    else {
      const before = rows(db); const sql = fs.readFileSync(candidate, 'utf8');
      const expected = expectedSchema(migrationsDir, sql);
      db.exec(sql); db.exec(markerSql);
      const integrity = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
      if (!isDeepStrictEqual(before, rows(db)) || !isDeepStrictEqual(expected, db.prepare(schemaQuery).all()) ||
          integrity.length !== 1 || integrity[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
        failure = { ok: false, reason: 'verification_failed' };
      } else {
        db.exec('COMMIT'); return { ok: true, committed: true };
      }
    }
  } catch { /* Never return data, SQL or internal error details. */ }
  try { if (!db.isTransaction) return { ok: false, reason: 'rollback_failed' }; db.exec('ROLLBACK'); }
  catch { return { ok: false, reason: 'rollback_failed' }; }
  return failure;
}
