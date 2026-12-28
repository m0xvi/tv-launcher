import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { DESIGNER_LAB_MIGRATIONS } from './designer-schema-preflight.js';

/**
 * SYNTHETIC LAB ONLY. No CLI, file paths, app mount or restore authorization.
 * Caller supplies two detached, trusted, read-only snapshots; this function
 * cannot establish their origin, freshness, or that traffic has been stopped.
 * Never return identities, account fields, SQL, hashes, paths or exception text.
 */
type User = { id: string; email: string; role: string; role_id: string | null; property_id: string | null; password_hash: string; is_active: number };
type Role = { id: string; name: string; permissions_json: string };
type Membership = { user_id: string; property_id: string; role_id: string };
type Hotel = { id: string; archived: number };
type Snapshot = { users: Map<string, User>; roles: Map<string, Role>; memberships: Map<string, string[]>; hotels: Map<string, Hotel> };
export type RestoreAccountComparison =
  | { ok: false; restoreAuthorized: false; reason: 'read_only_required' | 'unsupported_schema' | 'integrity' | 'invalid_data' | 'inspection_failed' }
  | { ok: true; restoreAuthorized: false; users: { addedInCopy: number; missingFromCopy: number; passwordChanged: number; emailChanged: number; roleChanged: number; hotelChanged: number; activeChanged: number; membershipChanged: number }; roles: { addedInCopy: number; missingFromCopy: number; changed: number }; hotels: { addedInCopy: number; missingFromCopy: number; archiveChanged: number } };
const MAX_ROWS = 10_000;
const here = path.dirname(fileURLToPath(import.meta.url));
const schemaQuery = `SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type,name`;
let expected: unknown[][] | undefined;
function expectedSchemas(): unknown[][] {
  if (expected) return expected;
  const cases: unknown[][] = [];
  for (const mode of ['stock', 'role', 'sessions', 'generation']) {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('PRAGMA foreign_keys=ON');
      db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
      for (const name of DESIGNER_LAB_MIGRATIONS) db.exec(fs.readFileSync(path.join(here, '../db/migrations', name), 'utf8'));
      if (mode !== 'stock') {
        db.exec('BEGIN IMMEDIATE');
        db.exec(fs.readFileSync(path.join(here, 'designer-role-schema-candidate.sql'), 'utf8'));
        if (mode === 'sessions' || mode === 'generation') db.exec(fs.readFileSync(path.join(here, 'designer-session-schema-candidate.sql'), 'utf8'));
        if (mode === 'generation') db.exec(fs.readFileSync(path.join(here, 'designer-session-generation-candidate.sql'), 'utf8'));
        db.exec('COMMIT');
      }
      cases.push(db.prepare(schemaQuery).all());
    } finally { db.close(); }
  }
  expected = cases; return cases;
}
function text(value: unknown, max = 8192): value is string { return typeof value === 'string' && value.length > 0 && value.length <= max; }
function nullableText(value: unknown): boolean { return value === null || text(value); }
function snapshot(db: DatabaseSync): Snapshot {
  // Reject oversized or non-text fields inside SQLite before materializing them in JS.
  if (db.prepare(`SELECT 1 FROM users WHERE typeof(id)!='text' OR length(id)>256 OR typeof(email)!='text' OR length(email)>254
      OR typeof(role)!='text' OR length(role)>256 OR (role_id IS NOT NULL AND (typeof(role_id)!='text' OR length(role_id)>256))
      OR (property_id IS NOT NULL AND (typeof(property_id)!='text' OR length(property_id)>256))
      OR typeof(password_hash)!='text' OR length(password_hash)>1024 LIMIT 1`).get() ||
      db.prepare("SELECT 1 FROM roles WHERE typeof(id)!='text' OR length(id)>256 OR typeof(name)!='text' OR length(name)>256 OR typeof(permissions_json)!='text' OR length(permissions_json)>8192 LIMIT 1").get() ||
      db.prepare("SELECT 1 FROM property_memberships WHERE typeof(user_id)!='text' OR length(user_id)>256 OR typeof(property_id)!='text' OR length(property_id)>256 OR typeof(role_id)!='text' OR length(role_id)>256 LIMIT 1").get() ||
      db.prepare("SELECT 1 FROM properties WHERE typeof(id)!='text' OR length(id)>256 LIMIT 1").get()) throw new Error('invalid');
  if (db.prepare(`SELECT 1 FROM users u LEFT JOIN properties p ON p.id=u.property_id
    WHERE u.is_active=1 AND u.role!='super_admin' AND p.id IS NULL LIMIT 1`).get()) throw new Error('invalid');
  const users = db.prepare('SELECT id,email,role,role_id,property_id,password_hash,is_active FROM users LIMIT ?').all(MAX_ROWS + 1) as User[];
  const roles = db.prepare('SELECT id,name,permissions_json FROM roles LIMIT ?').all(MAX_ROWS + 1) as Role[];
  const memberships = db.prepare('SELECT user_id,property_id,role_id FROM property_memberships LIMIT ?').all(MAX_ROWS + 1) as Membership[];
  const hotels = db.prepare('SELECT id,CASE WHEN archived_at IS NULL THEN 0 ELSE 1 END AS archived FROM properties LIMIT ?').all(MAX_ROWS + 1) as Hotel[];
  if ([users, roles, memberships, hotels].some(rows => rows.length > MAX_ROWS)) throw new Error('invalid');
  if (users.some(u => !text(u.id) || !text(u.email) || !text(u.role) || !nullableText(u.role_id) || !nullableText(u.property_id) || !text(u.password_hash) || (u.is_active !== 0 && u.is_active !== 1)) ||
      roles.some(r => !text(r.id) || !text(r.name) || !text(r.permissions_json, 65536)) ||
      memberships.some(m => !text(m.user_id) || !text(m.property_id) || !text(m.role_id)) ||
      hotels.some(h => !text(h.id) || (h.archived !== 0 && h.archived !== 1))) throw new Error('invalid');
  const index = <T extends { id: string }>(items: T[]) => { const map = new Map(items.map(item => [item.id, item])); if (map.size !== items.length) throw new Error('invalid'); return map; };
  const byUser = new Map<string, string[]>();
  for (const m of memberships) { const entries = byUser.get(m.user_id) ?? []; entries.push(JSON.stringify([m.property_id, m.role_id])); byUser.set(m.user_id, entries); }
  for (const entries of byUser.values()) entries.sort();
  return { users: index(users), roles: index(roles), hotels: index(hotels), memberships: byUser };
}
function counts<T>(current: Map<string, T>, copy: Map<string, T>) {
  let addedInCopy = 0; let missingFromCopy = 0;
  for (const key of copy.keys()) if (!current.has(key)) addedInCopy++;
  for (const key of current.keys()) if (!copy.has(key)) missingFromCopy++;
  return { addedInCopy, missingFromCopy };
}
function fail(reason: Extract<RestoreAccountComparison, { ok: false }>['reason']): RestoreAccountComparison { return { ok: false, restoreAuthorized: false, reason }; }
export function compareLabRestoreAccounts(currentDb: DatabaseSync, copyDb: DatabaseSync): RestoreAccountComparison {
  try {
    for (const db of [currentDb, copyDb]) {
      if (!db.isTransaction || (db.prepare('PRAGMA query_only').get() as { query_only: number }).query_only !== 1) return fail('read_only_required');
      if ((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys !== 1 ||
          (db.prepare('PRAGMA database_list').all() as Array<{ name: string }>).some(row => row.name !== 'main' && row.name !== 'temp') ||
          db.prepare('SELECT 1 FROM temp.sqlite_schema LIMIT 1').get()) return fail('unsupported_schema');
      const applied = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{ version: string }>;
      if (!isDeepStrictEqual(applied.map(row => row.version), DESIGNER_LAB_MIGRATIONS) || !expectedSchemas().some(expectedSchema => isDeepStrictEqual(db.prepare(schemaQuery).all(), expectedSchema))) return fail('unsupported_schema');
      if ((db.prepare('PRAGMA quick_check(1)').get() as { quick_check?: string })?.quick_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) return fail('integrity');
    }
    if (!isDeepStrictEqual(currentDb.prepare(schemaQuery).all(), copyDb.prepare(schemaQuery).all())) return fail('unsupported_schema');
    let current: Snapshot; let copy: Snapshot;
    try { current = snapshot(currentDb); copy = snapshot(copyDb); } catch { return fail('invalid_data'); }
    const users = { ...counts(current.users, copy.users), passwordChanged: 0, emailChanged: 0, roleChanged: 0, hotelChanged: 0, activeChanged: 0, membershipChanged: 0 };
    for (const [id, u] of current.users) {
      const other = copy.users.get(id); if (!other) continue;
      if (u.password_hash !== other.password_hash) users.passwordChanged++;
      if (u.email !== other.email) users.emailChanged++;
      if (u.role !== other.role || u.role_id !== other.role_id) users.roleChanged++;
      if (u.property_id !== other.property_id) users.hotelChanged++;
      if (u.is_active !== other.is_active) users.activeChanged++;
    }
    for (const id of new Set([...current.memberships.keys(), ...copy.memberships.keys()])) {
      if (!isDeepStrictEqual(current.memberships.get(id) ?? [], copy.memberships.get(id) ?? [])) users.membershipChanged++;
    }
    const roles = { ...counts(current.roles, copy.roles), changed: 0 };
    for (const [id, role] of current.roles) { const other = copy.roles.get(id); if (other && (role.name !== other.name || role.permissions_json !== other.permissions_json)) roles.changed++; }
    const hotels = { ...counts(current.hotels, copy.hotels), archiveChanged: 0 };
    for (const [id, hotel] of current.hotels) { const other = copy.hotels.get(id); if (other && hotel.archived !== other.archived) hotels.archiveChanged++; }
    return { ok: true, restoreAuthorized: false, users, roles, hotels };
  } catch { return fail('inspection_failed'); }
}
