import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';

/**
 * LABORATORY ONLY. This is not called by the app and does not migrate a database.
 * Run only against synthetic or explicitly authorized isolated copies. The caller
 * must hold a write-locking transaction (BEGIN IMMEDIATE); db.isTransaction alone
 * cannot prove which kind of transaction it is. Never print rows or schema SQL.
 */
export const DESIGNER_LAB_MIGRATIONS = [
  '001_initial_schema.sql', '002_integration_secrets.sql', '003_p1_lifecycle.sql',
  '004_normalize_properties_rooms.sql', '005_property_archive.sql', '006_scoped_staff.sql',
  '007_tv_appearance.sql', '008_custom_tv_guide.sql', '009_tv_appearance_editor.sql', '010_tv_fonts.sql',
];
const schemaQuery = `SELECT type, name, tbl_name, sql FROM main.sqlite_schema
  WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name`;
export type SchemaPreflightResult =
  | { ok: true }
  | { ok: false; reason: 'transaction_required' | 'foreign_keys_disabled' | 'attachments_or_temp' | 'migration_set' | 'schema_mismatch' | 'integrity' | 'foreign_keys' | 'unscoped_staff' | 'inspection_failed' };

export function inspectDesignerSchema(db: DatabaseSync, migrationsDir: string): SchemaPreflightResult {
  // Caller must hold BEGIN IMMEDIATE for the laboratory migration exercise.
  return inspectDesignerSchemaSnapshot(db, migrationsDir);
}

/** Read-only snapshot inspection only; success is NOT authorization to migrate. */
export function inspectDesignerSchemaSnapshot(db: DatabaseSync, migrationsDir: string): SchemaPreflightResult {
  if (!db.isTransaction) return { ok: false, reason: 'transaction_required' };
  let expected: DatabaseSync | undefined;
  try {
    if ((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys !== 1) return { ok: false, reason: 'foreign_keys_disabled' };
    const attached = db.prepare('PRAGMA database_list').all() as Array<{ name: string }>;
    if (attached.some(row => row.name !== 'main' && row.name !== 'temp') ||
        db.prepare('SELECT name FROM temp.sqlite_schema LIMIT 1').get()) return { ok: false, reason: 'attachments_or_temp' };
    const files = fs.readdirSync(migrationsDir).filter(file => file.endsWith('.sql')).sort();
    const applied = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{ version: string }>;
    if (!isDeepStrictEqual(files, DESIGNER_LAB_MIGRATIONS) || !isDeepStrictEqual(applied.map(row => row.version), DESIGNER_LAB_MIGRATIONS)) return { ok: false, reason: 'migration_set' };
    expected = new DatabaseSync(':memory:');
    expected.exec('PRAGMA foreign_keys = ON');
    // Match the migration runner's initial table creation exactly.
    expected.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
    for (const file of DESIGNER_LAB_MIGRATIONS) expected.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    if (!isDeepStrictEqual(db.prepare(schemaQuery).all(), expected.prepare(schemaQuery).all())) return { ok: false, reason: 'schema_mismatch' };
    const check = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
    if (check.length !== 1 || check[0].integrity_check !== 'ok') return { ok: false, reason: 'integrity' };
    if (db.prepare('PRAGMA foreign_key_check').get()) return { ok: false, reason: 'foreign_keys' };
    if (db.prepare(`SELECT 1 FROM users u LEFT JOIN properties p ON p.id = u.property_id
      WHERE u.is_active = 1 AND u.role != 'super_admin' AND p.id IS NULL LIMIT 1`).get()) return { ok: false, reason: 'unscoped_staff' };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'inspection_failed' };
  } finally { expected?.close(); }
}
