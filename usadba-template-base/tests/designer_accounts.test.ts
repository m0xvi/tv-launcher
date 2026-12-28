import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { User } from '../server/types';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-account-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-account-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-account-bootstrap-password';
const db = await import('../server/db');
const { issueUserToken, verifyUserToken, verifyPassword } = await import('../server/auth');
const { createDesignerAccount, revokeDesignerAccount, DesignerAccountDenied, DesignerAccountInvalid, DesignerAccountUnavailable } = await import('../server/designerAccounts');

test('experimental accounts are scoped, individually revocable, audited and atomic', () => {
  try {
    const a = db.addProperty({ name: 'A', type: 'hotel' }); const b = db.addProperty({ name: 'B', type: 'hotel' });
    const managerA = db.createUser({ email: 'manager-a@invalid.test', name: 'Manager A', password: 'manager-password-123', role: 'manager', propertyId: a.id });
    const managerB = db.createUser({ email: 'manager-b@invalid.test', name: 'Manager B', password: 'manager-password-123', role: 'manager', propertyId: b.id });
    const receptionist = db.createUser({ email: 'reception@invalid.test', name: 'Desk', password: 'manager-password-123', role: 'receptionist', propertyId: a.id });
    const root = db.listUsers().find(user => user.role === 'super_admin')!;
    const input = { email: ' Designer@Invalid.test ', name: ' Designer ', password: 'secure-sample-password' };
    const conn = db.getDb(); const before = db.listUsers().length;
    assert.throws(() => createDesignerAccount(managerA.id, a.id, input), DesignerAccountUnavailable);
    assert.equal(db.listUsers().length, before, 'stock schema remains untouched and role remains disabled');
    // This schema change and role row are strictly inside a synthetic test DB.
    conn.exec('BEGIN IMMEDIATE');
    try {
      conn.exec(fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8'));
      conn.exec("INSERT INTO roles VALUES ('role-designer', 'designer', '[]')"); conn.exec('COMMIT');
    } catch (error) { conn.exec('ROLLBACK'); throw error; }
    assert.throws(() => createDesignerAccount(managerB.id, a.id, input), DesignerAccountDenied);
    assert.throws(() => createDesignerAccount(receptionist.id, a.id, input), DesignerAccountDenied);
    assert.throws(() => createDesignerAccount(managerA.id, a.id, { ...input, password: 'short' }), DesignerAccountInvalid);
    assert.throws(() => createDesignerAccount(managerA.id, a.id, { ...input, email: 'bad email' }), DesignerAccountInvalid);
    assert.throws(() => createDesignerAccount(managerA.id, a.id, { ...input, name: 'Bad\nName' }), DesignerAccountInvalid);
    conn.exec(`UPDATE roles SET permissions_json = '["*"]' WHERE id = 'role-designer'`);
    assert.throws(() => createDesignerAccount(root.id, a.id, input), DesignerAccountUnavailable);
    conn.exec("UPDATE roles SET permissions_json = '[]' WHERE id = 'role-designer'");
    const created = createDesignerAccount(managerA.id, a.id, input);
    assert.equal(created.email, 'designer@invalid.test'); assert.equal(created.name, 'Designer'); assert.equal(created.propertyId, a.id);
    assert.equal(JSON.stringify(created).includes(input.password), false);
    const row = conn.prepare('SELECT password_hash, role, role_id, is_active FROM users WHERE id = ?').get(created.id) as { password_hash: string; role: string; role_id: string; is_active: number };
    assert.equal(row.role, 'designer'); assert.equal(row.role_id, 'role-designer'); assert.equal(row.is_active, 1);
    assert.equal(verifyPassword(input.password, row.password_hash), true);
    assert.ok(conn.prepare("SELECT 1 FROM property_memberships WHERE user_id = ? AND property_id = ? AND role_id = 'role-designer'").get(created.id, a.id));
    assert.throws(() => createDesignerAccount(managerA.id, a.id, { ...input, email: 'DESIGNER@invalid.test' }), DesignerAccountInvalid);
    assert.throws(() => createDesignerAccount(managerB.id, a.id, { ...input, email: 'other@invalid.test' }), DesignerAccountDenied);
    const token = issueUserToken(created as unknown as User);
    assert.ok(verifyUserToken(token));
    assert.throws(() => revokeDesignerAccount(managerB.id, a.id, created.id), DesignerAccountDenied);
    assert.equal(revokeDesignerAccount(managerA.id, a.id, managerA.id), false, 'cannot revoke a non-designer through this service');
    assert.ok(verifyUserToken(token));
    // Audit failure rolls back the account change, not just the log.
    conn.exec("CREATE TRIGGER reject_designer_account BEFORE INSERT ON audit_logs WHEN NEW.action LIKE 'DESIGNER_ACCOUNT_%' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
    assert.throws(() => revokeDesignerAccount(managerA.id, a.id, created.id), /audit unavailable/);
    assert.ok(verifyUserToken(token));
    assert.throws(() => createDesignerAccount(root.id, b.id, { ...input, email: 'new@invalid.test' }), /audit unavailable/);
    assert.equal(conn.prepare("SELECT 1 FROM users WHERE email = 'new@invalid.test'").get(), undefined);
    conn.exec('DROP TRIGGER reject_designer_account');
    assert.equal(revokeDesignerAccount(managerA.id, a.id, created.id), true);
    assert.equal(verifyUserToken(token), null);
    assert.equal(revokeDesignerAccount(managerA.id, a.id, created.id), false);
    assert.throws(() => createDesignerAccount(root.id, a.id, input), DesignerAccountInvalid, 'inactive emails cannot be silently reused');
    const logs = db.getRecentAuditLogs(30, a.id).filter(entry => entry.action.startsWith('DESIGNER_ACCOUNT_'));
    assert.deepEqual(logs.map(log => log.action).sort(), ['DESIGNER_ACCOUNT_CREATED', 'DESIGNER_ACCOUNT_REVOKED']);
    assert.doesNotMatch(JSON.stringify(logs), /secure-sample-password|designer@invalid\.test/);
    conn.prepare('UPDATE properties SET archived_at = ? WHERE id = ?').run('now', b.id);
    assert.throws(() => createDesignerAccount(root.id, b.id, { ...input, email: 'other@invalid.test' }), DesignerAccountDenied);
    conn.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(managerA.id);
    assert.throws(() => revokeDesignerAccount(managerA.id, a.id, created.id), DesignerAccountDenied);
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
