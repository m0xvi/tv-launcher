import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { DESIGNER_LAB_MIGRATIONS } from './designerSchemaPreflight.js';
import { matchesDesignerPilotSchema } from './designerRoleMigrationPilot.js';
import { createDesignerFontNamesSchema } from './designerFontNames.js';
import { labSchemaSafe } from '../experiments/designer-session-service.js';
import { safeSchema, type LabGenerationSource } from '../experiments/designer-session-generation.js';

/** Pilot candidate; no backup, restore authorization or protection from an older image.
 * Call before opening a listener. A stale lock after a crash requires operator review. */
export function prepareDesignerPilotRuntime(databasePath: string, migrationsDir: string, openConnection: () => DatabaseSync): { source: LabGenerationSource; release: () => void } {
  let fd: number | undefined; let lockPath = ''; let lockStat: fs.Stats | undefined;
  const release = () => {
    if (fd === undefined) return;
    const held = fd; fd = undefined;
    try {
      const current = fs.lstatSync(lockPath);
      if (lockStat && current.isFile() && current.dev === lockStat.dev && current.ino === lockStat.ino) fs.unlinkSync(lockPath);
    } catch { /* A missing or replaced lock is never removed. */ }
    try { fs.closeSync(held); } catch { /* Idempotent cleanup. */ }
  };
  const checkSchema = (db: DatabaseSync) => {
    if (!db.isTransaction || !matchesDesignerPilotSchema(db, migrationsDir) || !labSchemaSafe(db) || !safeSchema(db)) throw new Error('Pilot schema unavailable');
    const versions = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{version: string}>;
    const files = fs.readdirSync(migrationsDir).filter(file => file.endsWith('.sql')).sort();
    if (!isDeepStrictEqual(files, DESIGNER_LAB_MIGRATIONS) || !isDeepStrictEqual(versions.map(row => row.version), DESIGNER_LAB_MIGRATIONS)) throw new Error('Pilot schema unavailable');
    const marker = db.prepare('SELECT version FROM designer_role_pilot_version').all() as Array<{version: number}>;
    if (marker.length !== 1 || marker[0].version !== 1 || !db.prepare("SELECT 1 FROM roles WHERE id='role-designer' AND name='designer' AND permissions_json='[]'").get() ||
        (db.prepare('PRAGMA quick_check(1)').get() as {quick_check: string}).quick_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Pilot schema unavailable');
  };
  try {
    const absolute = path.resolve(databasePath); const stat = fs.lstatSync(absolute);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('Pilot database unavailable');
    const real = fs.realpathSync(absolute); lockPath = `${real}.designer-pilot.lock`;
    const sameDatabaseFile = () => { const current = fs.lstatSync(real); return current.isFile() && !current.isSymbolicLink() && current.dev === stat.dev && current.ino === stat.ino && current.nlink === 1; };
    if (!sameDatabaseFile()) throw new Error('Pilot database unavailable');
    fd = fs.openSync(lockPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    lockStat = fs.fstatSync(fd);
    // Read-only preflight precedes getDb(), whose normal startup can run migrations.
    const check = new DatabaseSync(real, { readOnly: true });
    try { check.exec('PRAGMA query_only=ON; PRAGMA foreign_keys=ON; BEGIN'); checkSchema(check); check.exec('ROLLBACK'); }
    finally { if (check.isTransaction) check.exec('ROLLBACK'); check.close(); }
    if (!sameDatabaseFile()) throw new Error('Pilot database unavailable');
    const db = openConnection();
    const main = (db.prepare('PRAGMA database_list').all() as Array<{name: string; file: string}>).find(row => row.name === 'main');
    if (!main?.file || fs.realpathSync(main.file) !== real || !sameDatabaseFile() || db.isTransaction) throw new Error('Pilot database unavailable');
    db.exec('BEGIN IMMEDIATE');
    try {
      checkSchema(db);
      // Upgrade only an already verified legacy pilot schema, under the same write transaction.
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='designer_font_names'").get()) {
        createDesignerFontNamesSchema(db);
        checkSchema(db);
      }
      db.exec('DELETE FROM designer_lab_sessions');
      const sessions = db.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as {n: number};
      const bindings = db.prepare('SELECT count(*) AS n FROM designer_lab_session_generations').get() as {n: number};
      if (sessions.n !== 0 || bindings.n !== 0) throw new Error('Pilot cleanup unavailable');
      db.prepare('INSERT INTO audit_logs (timestamp,actor,action,room_id,property_id,details) VALUES (?, ?, ?, NULL, NULL, NULL)').run(new Date().toISOString(), 'system', 'DESIGNER_PILOT_START');
      db.exec('COMMIT');
    } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    const generation = `gen_${crypto.randomBytes(16).toString('hex')}`;
    return { source: { readCurrent: () => generation }, release };
  } catch { release(); throw new Error('Designer pilot startup unavailable'); }
}
