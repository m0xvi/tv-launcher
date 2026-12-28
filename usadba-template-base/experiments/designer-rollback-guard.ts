import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { DESIGNER_LAB_MIGRATIONS } from './designer-schema-preflight.js';

export type RollbackAssessment =
  | { status: 'blocked'; reason: 'read_only_snapshot_required' | 'foreign_keys_disabled' | 'attachments_or_temp' | 'migration_set' | 'schema_mismatch' | 'integrity' | 'foreign_keys' | 'designer_data_present' | 'inspection_failed' }
  | { status: 'no_designer_rows_detected'; authorized: false };
const schemaQuery = `SELECT type, name, tbl_name, sql FROM main.sqlite_schema
  WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name`;
const candidateFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'designer-role-schema-candidate.sql');

/** Laboratory analysis of one read-only snapshot, never an authorization to roll back.
 * Returns no account details; does not revoke, transform, delete or restore anything. */
export function assessDesignerRollbackSnapshot(db: DatabaseSync, migrationsDir: string): RollbackAssessment {
  let expected: DatabaseSync | undefined;
  try {
    if (!db.isTransaction || (db.prepare('PRAGMA query_only').get() as { query_only: number }).query_only !== 1) return { status: 'blocked', reason: 'read_only_snapshot_required' };
    if ((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys !== 1) return { status: 'blocked', reason: 'foreign_keys_disabled' };
    const attached = db.prepare('PRAGMA database_list').all() as Array<{ name: string }>;
    if (attached.some(row => row.name !== 'main' && row.name !== 'temp') || db.prepare('SELECT name FROM temp.sqlite_schema LIMIT 1').get()) return { status: 'blocked', reason: 'attachments_or_temp' };
    const files = fs.readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort();
    const applied = (db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{ version: string }>).map(row => row.version);
    if (!isDeepStrictEqual(files, DESIGNER_LAB_MIGRATIONS) || !isDeepStrictEqual(applied, DESIGNER_LAB_MIGRATIONS)) return { status: 'blocked', reason: 'migration_set' };
    expected = new DatabaseSync(':memory:'); expected.exec('PRAGMA foreign_keys = ON');
    expected.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
    for (const file of DESIGNER_LAB_MIGRATIONS) expected.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    expected.exec('BEGIN IMMEDIATE'); expected.exec(fs.readFileSync(candidateFile, 'utf8')); expected.exec('COMMIT');
    if (!isDeepStrictEqual(db.prepare(schemaQuery).all(), expected.prepare(schemaQuery).all())) return { status: 'blocked', reason: 'schema_mismatch' };
    const integrity = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') return { status: 'blocked', reason: 'integrity' };
    if (db.prepare('PRAGMA foreign_key_check').get()) return { status: 'blocked', reason: 'foreign_keys' };
    // Include inactive accounts and unused role rows: old CHECK constraints reject both.
    if (db.prepare("SELECT 1 FROM roles WHERE name = 'designer' LIMIT 1").get() || db.prepare("SELECT 1 FROM users WHERE role = 'designer' LIMIT 1").get()) {
      return { status: 'blocked', reason: 'designer_data_present' };
    }
    return { status: 'no_designer_rows_detected', authorized: false };
  } catch { return { status: 'blocked', reason: 'inspection_failed' }; }
  finally { expected?.close(); }
}
