import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-account-compare-'));
process.env.DB_PATH = path.join(tmp, 'live.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-compare-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-bootstrap-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { compareLabRestoreAccounts } = await import('../experiments/designer-restore-account-comparison');
const digest = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function compare(currentPath: string, copyPath: string) {
  const current = new DatabaseSync(currentPath, { readOnly: true }); const copy = new DatabaseSync(copyPath, { readOnly: true });
  try {
    for (const conn of [current, copy]) conn.exec('PRAGMA query_only=ON; PRAGMA foreign_keys=ON; BEGIN');
    return compareLabRestoreAccounts(current, copy);
  } finally {
    for (const conn of [current, copy]) { if (conn.isTransaction) conn.exec('ROLLBACK'); conn.close(); }
  }
}

test('synthetic account snapshots report only aggregate changes and never authorize a restore', () => {
  try {
    const hotelA = db.addProperty({ name: 'SECRET-HOTEL-A', type: 'hotel' }); const hotelB = db.addProperty({ name: 'SECRET-HOTEL-B', type: 'hotel' });
    const removedHotel = db.addProperty({ name: 'SECRET-OLD-HOTEL', type: 'hotel' });
    const manager = db.createUser({ email: 'SECRET-manager@invalid.test', name: 'SECRET-manager', password: 'manager-password-123', role: 'manager', propertyId: hotelA.id });
    const conn = db.getDb();
    const stock = path.join(tmp, 'stock.db'); conn.prepare('VACUUM INTO ?').run(stock);
    const apply = (file: string) => { conn.exec('BEGIN IMMEDIATE'); try { conn.exec(fs.readFileSync(path.resolve('experiments', file), 'utf8')); conn.exec('COMMIT'); } catch (error) { conn.exec('ROLLBACK'); throw error; } };
    apply('designer-role-schema-candidate.sql');
    conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')");
    const roleOnly = path.join(tmp, 'role.db'); conn.prepare('VACUUM INTO ?').run(roleOnly);
    apply('designer-session-schema-candidate.sql');
    const sessionOnly = path.join(tmp, 'session.db'); conn.prepare('VACUUM INTO ?').run(sessionOnly);
    apply('designer-session-generation-candidate.sql');
    for (const file of [stock, roleOnly, sessionOnly]) assert.deepEqual([compare(file, file).ok, compare(file, file).restoreAuthorized], [true, false]);
    assert.deepEqual(compare(roleOnly, sessionOnly), { ok: false, restoreAuthorized: false, reason: 'unsupported_schema' });
    const designer = createDesignerAccount(manager.id, hotelA.id, { email: 'SECRET-designer@invalid.test', name: 'SECRET-designer', password: 'designer-password-123' });
    const removed = db.createUser({ email: 'SECRET-removed@invalid.test', name: 'SECRET-removed', password: 'removed-password-123', role: 'manager', propertyId: hotelA.id });
    const old = path.join(tmp, 'old.db'); conn.prepare('VACUUM INTO ?').run(old);
    conn.prepare('DELETE FROM users WHERE id=?').run(removed.id);
    conn.prepare('DELETE FROM properties WHERE id=?').run(removedHotel.id);
    conn.prepare("DELETE FROM roles WHERE name='receptionist'").run();
    db.createUser({ email: 'SECRET-new@invalid.test', name: 'SECRET-new', password: 'new-password-123', role: 'manager', propertyId: hotelA.id });
    conn.prepare('UPDATE users SET email=?,password_hash=?,role=?,role_id=?,property_id=?,is_active=? WHERE id=?').run('SECRET-changed@invalid.test', 'SECRET-NEW-HASH', 'manager', 'role-manager', hotelB.id, 0, designer.id);
    conn.prepare('UPDATE property_memberships SET property_id=?,role_id=? WHERE user_id=?').run(hotelB.id, 'role-manager', designer.id);
    conn.prepare('UPDATE roles SET permissions_json=? WHERE id=?').run('["CHANGED-SECRET"]', 'role-manager');
    conn.prepare('UPDATE properties SET archived_at=? WHERE id=?').run('2026-01-01', hotelB.id);
    db.addProperty({ name: 'SECRET-NEW-HOTEL', type: 'hotel' });
    const current = path.join(tmp, 'current.db'); conn.prepare('VACUUM INTO ?').run(current);
    const hashes = [digest(current), digest(old)]; const result = compare(current, old);
    assert.deepEqual(result, { ok: true, restoreAuthorized: false,
      users: { addedInCopy: 1, missingFromCopy: 1, passwordChanged: 1, emailChanged: 1, roleChanged: 1, hotelChanged: 1, activeChanged: 1, membershipChanged: 3 },
      roles: { addedInCopy: 1, missingFromCopy: 0, changed: 1 }, hotels: { addedInCopy: 1, missingFromCopy: 1, archiveChanged: 1 } });
    assert.deepEqual([digest(current), digest(old)], hashes, 'inspection must not modify copies');
    assert.doesNotMatch(JSON.stringify(result), /SECRET|invalid\.test|usr-|hotel-|role-manager|HASH|\.db/);
    const identical = compare(current, current);
    assert.deepEqual(identical, { ok: true, restoreAuthorized: false,
      users: { addedInCopy: 0, missingFromCopy: 0, passwordChanged: 0, emailChanged: 0, roleChanged: 0, hotelChanged: 0, activeChanged: 0, membershipChanged: 0 },
      roles: { addedInCopy: 0, missingFromCopy: 0, changed: 0 }, hotels: { addedInCopy: 0, missingFromCopy: 0, archiveChanged: 0 } });
    assert.equal(identical.restoreAuthorized, false, 'identical snapshots never imply permission to restore');
    const open = new DatabaseSync(old, { readOnly: true });
    try { open.exec('BEGIN'); assert.deepEqual(compareLabRestoreAccounts(open, open), { ok: false, restoreAuthorized: false, reason: 'read_only_required' }); open.exec('ROLLBACK'); }
    finally { open.close(); }
    conn.exec('CREATE TABLE unexpected_private_schema (secret TEXT)');
    const altered = path.join(tmp, 'altered.db'); conn.prepare('VACUUM INTO ?').run(altered);
    assert.deepEqual(compare(altered, old), { ok: false, restoreAuthorized: false, reason: 'unsupported_schema' });
    conn.exec('DROP TABLE unexpected_private_schema');
    conn.exec('PRAGMA foreign_keys=OFF');
    conn.prepare("INSERT INTO property_memberships VALUES ('bad-membership',?,'missing-hotel','role-designer','now')").run(designer.id);
    const brokenFk = path.join(tmp, 'broken-fk.db'); conn.prepare('VACUUM INTO ?').run(brokenFk);
    assert.deepEqual(compare(brokenFk, old), { ok: false, restoreAuthorized: false, reason: 'integrity' });
    conn.exec("DELETE FROM property_memberships WHERE id='bad-membership'; PRAGMA foreign_keys=ON");
    conn.prepare('UPDATE users SET is_active=7 WHERE id=?').run(designer.id);
    const invalid = path.join(tmp, 'invalid.db'); conn.prepare('VACUUM INTO ?').run(invalid);
    assert.deepEqual(compare(invalid, old), { ok: false, restoreAuthorized: false, reason: 'invalid_data' });
    conn.prepare('UPDATE users SET is_active=0,password_hash=? WHERE id=?').run('x'.repeat(1025), designer.id);
    const oversized = path.join(tmp, 'oversized.db'); conn.prepare('VACUUM INTO ?').run(oversized);
    assert.deepEqual(compare(oversized, old), { ok: false, restoreAuthorized: false, reason: 'invalid_data' });
    conn.prepare('UPDATE users SET password_hash=? WHERE id=?').run('hash', designer.id);
    conn.exec('BEGIN IMMEDIATE');
    const insert = conn.prepare("INSERT INTO users VALUES (?,?,?,'manager','role-manager',?,'hash',1,'now')");
    for (let i = 0; i < 10_001; i++) insert.run(`synthetic-${i}`, `synthetic-${i}@invalid.test`, 'Synthetic', hotelA.id);
    conn.exec('COMMIT');
    const overLimit = path.join(tmp, 'over-limit.db'); conn.prepare('VACUUM INTO ?').run(overLimit);
    assert.deepEqual(compare(overLimit, old), { ok: false, restoreAuthorized: false, reason: 'invalid_data' });
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
