import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { DESIGNER_LAB_MIGRATIONS, inspectDesignerSchema, type SchemaPreflightResult } from './designerSchemaPreflight.js';
import { createDesignerFontNamesSchema } from './designerFontNames.js';
import { DESIGNER_DRAFT_SCHEMA } from './designerDraftTemplates.js';
import { DESIGNER_PUBLISHED_SCENES_SCHEMA } from './designerPublishedScenes.js';

// Pilot candidate only: not called by getDb(), createApp(), or any CLI.
// The caller's assertions do not prove isolation, backup, or service shutdown.
// Never run on live data until rollback, access controls and rollout are reviewed.
type Reason = 'disabled' | 'copy_confirmation_required' | 'transaction_in_progress' | 'lock_failed' | 'preflight' | 'migration_failed' | 'verification_failed' | 'rollback_failed';
export type DesignerMigrationResult = { ok: true; committed: true } | { ok: false; reason: Reason; preflightReason?: Exclude<SchemaPreflightResult, {ok: true}>['reason'] };
const here = path.dirname(fileURLToPath(import.meta.url));
const candidate = path.resolve(here, '../db/designer/role-pilot-candidate.sql');
const sessionCandidate = path.resolve(here, '../db/designer/session-pilot-candidate.sql');
const generationCandidate = path.resolve(here, '../db/designer/generation-pilot-candidate.sql');
const seedRole = "INSERT INTO roles (id,name,permissions_json) VALUES ('role-designer','designer','[]')";
const markerSql = `CREATE TABLE designer_role_pilot_version (version INTEGER NOT NULL CHECK(version = 1)); INSERT INTO designer_role_pilot_version VALUES (1);`;
const schemaQuery = "SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type,name";

function rows(db: DatabaseSync) {
  return {
    roles: db.prepare('SELECT * FROM roles ORDER BY id').all(),
    users: db.prepare('SELECT * FROM users ORDER BY id').all(),
    memberships: db.prepare('SELECT * FROM property_memberships ORDER BY id').all(),
  };
}
function expectedSchema(migrationsDir: string, sql: string, sessionSql: string[], fontNames = false, drafts = false, publishedScenes = false) {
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
    expected.exec('BEGIN IMMEDIATE'); expected.exec(sql);
    for (const statement of sessionSql) expected.exec(statement);
    expected.exec(markerSql); if (fontNames) createDesignerFontNamesSchema(expected); if (drafts) expected.exec(DESIGNER_DRAFT_SCHEMA); if (publishedScenes) expected.exec(DESIGNER_PUBLISHED_SCENES_SCHEMA); expected.exec('COMMIT');
    return expected.prepare(schemaQuery).all();
  } finally { expected.close(); }
}

/** Exact schema comparison, not proof of file provenance or restore safety. */
export function matchesDesignerPilotSchema(db: DatabaseSync, migrationsDir: string): boolean {
  try {
    const sql = fs.readFileSync(candidate, 'utf8');
    const sessions = [fs.readFileSync(sessionCandidate, 'utf8'), fs.readFileSync(generationCandidate, 'utf8')];
    const actual = db.prepare(schemaQuery).all();
    return isDeepStrictEqual(expectedSchema(migrationsDir, sql, sessions), actual) ||
      isDeepStrictEqual(expectedSchema(migrationsDir, sql, sessions, true), actual) ||
      isDeepStrictEqual(expectedSchema(migrationsDir, sql, sessions, true, true), actual) ||
      isDeepStrictEqual(expectedSchema(migrationsDir, sql, sessions, true, true, true), actual);
  } catch { return false; }
}

/** Explicit candidate upgrade; not called at startup. Caller must stop other writers,
 * hold the pilot lock and arrange a verified backup before using a real database.
 * A previous image cannot start after this schema extension. */
export function migrateDesignerDraftSchema(db: DatabaseSync, migrationsDir: string): 'created' | 'already-present' {
  if (db.isTransaction) throw new Error('Draft migration requires its own transaction');
  db.exec('BEGIN IMMEDIATE');
  try {
    if ((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys !== 1) throw new Error('Foreign keys required');
    const sql = fs.readFileSync(candidate, 'utf8');
    const sessions = [fs.readFileSync(sessionCandidate, 'utf8'), fs.readFileSync(generationCandidate, 'utf8')];
    const before = expectedSchema(migrationsDir, sql, sessions, true);
    const after = expectedSchema(migrationsDir, sql, sessions, true, true);
    const withScenes = expectedSchema(migrationsDir, sql, sessions, true, true, true);
    const actual = db.prepare(schemaQuery).all();
    let result: 'created' | 'already-present';
    if (isDeepStrictEqual(actual, after) || isDeepStrictEqual(actual, withScenes)) result = 'already-present';
    else if (isDeepStrictEqual(actual, before)) { db.exec(DESIGNER_DRAFT_SCHEMA); result = 'created'; }
    else throw new Error('Unexpected pilot schema');
    const finalSchema = db.prepare(schemaQuery).all();
    if ((!isDeepStrictEqual(finalSchema, after) && !isDeepStrictEqual(finalSchema, withScenes)) ||
        (db.prepare('PRAGMA quick_check(1)').get() as { quick_check: string }).quick_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Draft migration verification failed');
    db.exec('COMMIT'); return result;
  } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
}

/** Explicit candidate upgrade. Caller must stop other writers, hold the pilot lock,
 * and arrange a verified backup. Older images will not accept the new schema. */
export function migrateDesignerPublishedScenesSchema(db: DatabaseSync, migrationsDir: string): 'created' | 'already-present' {
  if (db.isTransaction) throw new Error('Scene migration requires its own transaction');
  db.exec('BEGIN IMMEDIATE');
  try {
    if ((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys !== 1) throw new Error('Foreign keys required');
    const sql = fs.readFileSync(candidate, 'utf8');
    const sessions = [fs.readFileSync(sessionCandidate, 'utf8'), fs.readFileSync(generationCandidate, 'utf8')];
    const before = expectedSchema(migrationsDir, sql, sessions, true, true);
    const after = expectedSchema(migrationsDir, sql, sessions, true, true, true);
    const actual = db.prepare(schemaQuery).all();
    let result: 'created' | 'already-present';
    if (isDeepStrictEqual(actual, after)) result = 'already-present';
    else if (isDeepStrictEqual(actual, before)) { db.exec(DESIGNER_PUBLISHED_SCENES_SCHEMA); result = 'created'; }
    else throw new Error('Unexpected pilot schema');
    if (!isDeepStrictEqual(db.prepare(schemaQuery).all(), after) ||
        (db.prepare('PRAGMA quick_check(1)').get() as { quick_check: string }).quick_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Scene migration verification failed');
    db.exec('COMMIT'); return result;
  } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
}

/** Upgrade review drafts and published scenes together. The caller holds the pilot
 * lock and must arrange a verified backup; earlier images may reject the result. */
export function migrateDesignerReviewScenesSchema(db: DatabaseSync, migrationsDir: string): 'created' | 'already-present' {
  if (db.isTransaction) throw new Error('Review scene migration requires its own transaction');
  db.exec('BEGIN IMMEDIATE');
  try {
    if ((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys !== 1) throw new Error('Foreign keys required');
    const sql = fs.readFileSync(candidate, 'utf8');
    const sessions = [fs.readFileSync(sessionCandidate, 'utf8'), fs.readFileSync(generationCandidate, 'utf8')];
    const before = expectedSchema(migrationsDir, sql, sessions, true);
    const drafts = expectedSchema(migrationsDir, sql, sessions, true, true);
    const after = expectedSchema(migrationsDir, sql, sessions, true, true, true);
    const actual = db.prepare(schemaQuery).all();
    let result: 'created' | 'already-present';
    if (isDeepStrictEqual(actual, after)) result = 'already-present';
    else if (isDeepStrictEqual(actual, drafts)) { db.exec(DESIGNER_PUBLISHED_SCENES_SCHEMA); result = 'created'; }
    else if (isDeepStrictEqual(actual, before)) { db.exec(DESIGNER_DRAFT_SCHEMA); db.exec(DESIGNER_PUBLISHED_SCENES_SCHEMA); result = 'created'; }
    else throw new Error('Unexpected pilot schema');
    if (!isDeepStrictEqual(db.prepare(schemaQuery).all(), after) ||
        (db.prepare('PRAGMA quick_check(1)').get() as { quick_check: string }).quick_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Review scene migration verification failed');
    db.exec('COMMIT'); return result;
  } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
}

/** Disabled unless explicitly selected; intended only for disposable isolated copies.
 * Optionally prepares the session schema and role; no accounts, routes, backup or downgrade. */
export function applyDesignerRolePilot(db: DatabaseSync, migrationsDir: string, options: { enabled?: boolean; isolatedCopyConfirmed?: boolean; includeSessionSchema?: boolean } = {}): DesignerMigrationResult {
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
      const withSessions = options.includeSessionSchema === true;
      const sessionSql = withSessions ? [fs.readFileSync(sessionCandidate, 'utf8'), fs.readFileSync(generationCandidate, 'utf8')] : [];
      const expected = expectedSchema(migrationsDir, sql, sessionSql);
      db.exec(sql);
      if (withSessions) { for (const statement of sessionSql) db.exec(statement); db.exec(seedRole); }
      db.exec(markerSql);
      const after = rows(db);
      const newRole = after.roles.filter(role => role.id === 'role-designer');
      const preserved = { ...after, roles: withSessions ? after.roles.filter(role => role.id !== 'role-designer') : after.roles };
      const integrity = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
      if (!isDeepStrictEqual(before, preserved) || (withSessions && (newRole.length !== 1 || newRole[0].name !== 'designer' || newRole[0].permissions_json !== '[]')) ||
          !isDeepStrictEqual(expected, db.prepare(schemaQuery).all()) ||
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
