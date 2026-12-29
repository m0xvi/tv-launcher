import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';

/** Experimental only. No password verification, HTTP route or production migration. */
const TOKEN_FORMAT = /^dls_[A-Za-z0-9_-]{43}$/;
const LIFETIME_MS = 8 * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 10;
const LAB_OBJECTS = ['designer_lab_sessions', 'designer_lab_sessions_user', 'designer_lab_sessions_property', 'designer_lab_membership_insert', 'designer_lab_membership_delete', 'designer_lab_membership_update', 'designer_lab_user_update', 'designer_lab_role_update', 'designer_lab_property_archive'];
const objectQuery = `SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name IN (${LAB_OBJECTS.map(() => '?').join(',')}) ORDER BY type,name`;
let expectedObjects: unknown[] | undefined;
function expectedSchema(): unknown[] {
  if (expectedObjects) return expectedObjects;
  const expected = new DatabaseSync(':memory:');
  try {
    expected.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, role TEXT, role_id TEXT, property_id TEXT, is_active INTEGER, password_hash TEXT, email TEXT);
      CREATE TABLE properties(id TEXT PRIMARY KEY, archived_at TEXT);
      CREATE TABLE roles(id TEXT PRIMARY KEY, name TEXT, permissions_json TEXT);
      CREATE TABLE property_memberships(id TEXT PRIMARY KEY, user_id TEXT, property_id TEXT, role_id TEXT);`);
    expected.exec(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'designer-session-schema-candidate.sql'), 'utf8'));
    expectedObjects = expected.prepare(objectQuery).all(...LAB_OBJECTS);
    return expectedObjects;
  } finally { expected.close(); }
}
export function labSchemaSafe(db: DatabaseSync): boolean {
  const actual = db.prepare(objectQuery).all(...LAB_OBJECTS);
  if (!isDeepStrictEqual(actual, expectedSchema())) return false;
  const triggers = db.prepare("SELECT name FROM main.sqlite_schema WHERE type='trigger' AND tbl_name IN ('designer_lab_sessions','users','roles','properties','property_memberships')").all() as Array<{ name: string }>;
  if (triggers.some(trigger => !LAB_OBJECTS.includes(trigger.name))) return false;
  if (db.prepare("SELECT 1 FROM temp.sqlite_schema WHERE type='trigger' LIMIT 1").get()) return false;
  return !(db.prepare('PRAGMA database_list').all() as Array<{ name: string }>).some(row => row.name !== 'main' && row.name !== 'temp');
}
function digest(token: string): string { return crypto.createHash('sha256').update(token, 'utf8').digest('hex'); }
function validClock(now: number): boolean { return Number.isSafeInteger(now) && now >= 0 && now <= Number.MAX_SAFE_INTEGER - LIFETIME_MS; }
function foreignKeysEnabled(db: DatabaseSync): boolean { return (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys === 1; }
function activeIdentity(db: DatabaseSync, userId: string): { id: string; propertyId: string } | null {
  const row = db.prepare(`SELECT u.id, u.property_id FROM users u
    JOIN properties p ON p.id = u.property_id AND p.archived_at IS NULL
    JOIN roles r ON r.id = u.role_id AND r.id = 'role-designer' AND r.name = 'designer' AND r.permissions_json = '[]'
    JOIN property_memberships m ON m.user_id = u.id AND m.property_id = u.property_id AND m.role_id = r.id
    WHERE u.id = ? AND u.role = 'designer' AND u.is_active = 1
      AND (SELECT count(*) FROM property_memberships all_members WHERE all_members.user_id = u.id) = 1`).get(userId) as { id: string; property_id: string } | undefined;
  return row ? { id: row.id, propertyId: row.property_id } : null;
}

/** Caller must authenticate the user and own a write transaction. Never log the result. */
export function issueLabDesignerSession(db: DatabaseSync, userId: string, now = Date.now()): string {
  if (!db.isTransaction || !validClock(now) || !foreignKeysEnabled(db) || !labSchemaSafe(db)) throw new Error('Session unavailable');
  const identity = activeIdentity(db, userId);
  if (!identity) throw new Error('Session unavailable');
  db.prepare('DELETE FROM designer_lab_sessions WHERE user_id = ? AND expires_at <= ?').run(userId, now);
  const count = db.prepare('SELECT count(*) AS n FROM designer_lab_sessions WHERE user_id = ?').get(userId) as { n: number };
  if (Number(count.n) >= MAX_ACTIVE_SESSIONS) throw new Error('Session unavailable');
  const token = `dls_${crypto.randomBytes(32).toString('base64url')}`;
  db.prepare('INSERT INTO designer_lab_sessions(token_hash,user_id,property_id,created_at,expires_at) VALUES (?,?,?,?,?)')
    .run(digest(token), identity.id, identity.propertyId, now, now + LIFETIME_MS);
  return token;
}

/** The current role, hotel and membership are rechecked as well as session state. */
export function verifyLabDesignerSession(db: DatabaseSync, token: string, now = Date.now()): { id: string; propertyId: string } | null {
  if (typeof token !== 'string' || !TOKEN_FORMAT.test(token) || !validClock(now)) return null;
  try {
    if (!foreignKeysEnabled(db) || !labSchemaSafe(db)) return null;
    const row = db.prepare(`SELECT u.id, u.property_id FROM designer_lab_sessions s
      JOIN users u ON u.id = s.user_id AND u.property_id = s.property_id
      JOIN properties p ON p.id = u.property_id AND p.archived_at IS NULL
      JOIN roles r ON r.id = u.role_id AND r.id = 'role-designer' AND r.name = 'designer' AND r.permissions_json = '[]'
      JOIN property_memberships m ON m.user_id = u.id AND m.property_id = u.property_id AND m.role_id = r.id
      WHERE s.token_hash = ? AND s.expires_at > ? AND s.created_at <= ? AND u.role = 'designer' AND u.is_active = 1
        AND (SELECT count(*) FROM property_memberships all_members WHERE all_members.user_id = u.id) = 1`)
      .get(digest(token), now, now) as { id: string; property_id: string } | undefined;
    return row ? { id: row.id, propertyId: row.property_id } : null;
  } catch { return null; }
}

/** Caller owns a write transaction; this revokes only the presented lab session. */
export function revokeLabDesignerSession(db: DatabaseSync, token: string): boolean {
  if (!db.isTransaction || !foreignKeysEnabled(db) || !labSchemaSafe(db)) throw new Error('Session unavailable');
  if (typeof token !== 'string' || !TOKEN_FORMAT.test(token)) return false;
  return Number(db.prepare('DELETE FROM designer_lab_sessions WHERE token_hash = ?').run(digest(token)).changes) === 1;
}
