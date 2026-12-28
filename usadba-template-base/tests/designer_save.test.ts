import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-save-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-save-test-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'designer-save-bootstrap-password';
const db = await import('../server/db');
const { saveDesignerTextPatch, DesignerSaveForbidden } = await import('../server/designerSave');
const { InvalidDesignerPatch } = await import('../server/designerPatch');

test('experimental save validates current role and tenant, keeps closed fields, and audits atomically', () => {
  try {
    const a = db.addProperty({ name: 'A', type: 'hotel' });
    const b = db.addProperty({ name: 'B', type: 'hotel' });
    db.updateProperty(a.id, { wifiSsid: 'private-network', wifiPassword: 'private-password', whatsappContact: 'private-contact', defaultWelcomeImage: '/backgrounds/welcome-suite.svg' });
    const manager = db.createUser({ email: 'designer-save@invalid.test', name: 'Person', password: 'test-password-123', role: 'manager', propertyId: a.id });
    const connection = db.getDb();
    // Test-only simulation: designer is not a permitted database role yet.
    connection.exec('PRAGMA ignore_check_constraints = ON');
    try { connection.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(manager.id); }
    finally { connection.exec('PRAGMA ignore_check_constraints = OFF'); }
    const beforeB = db.getPropertyById(b.id)!;
    const result = saveDesignerTextPatch(manager.id, a.id, { subtitle: 'new subtitle', customGuide: [{ id: 'x', title: 'Guide', description: 'Public text', children: [] }] });
    assert.equal(result.subtitle, 'new subtitle');
    assert.equal(JSON.stringify(result).includes('private-password'), false);
    const saved = db.getPropertyById(a.id)!;
    assert.equal(saved.wifiPassword, 'private-password'); assert.equal(saved.wifiSsid, 'private-network');
    assert.equal(saved.whatsappContact, 'private-contact'); assert.equal(saved.defaultWelcomeImage, '/backgrounds/welcome-suite.svg');
    assert.deepEqual(db.getPropertyById(b.id), beforeB);
    const audit = db.getRecentAuditLogs(20, a.id).find(entry => entry.action === 'DESIGNER_UPDATE')!;
    assert.equal(audit.actor, manager.id);
    assert.deepEqual(JSON.parse(audit.details!), { fields: ['customGuide', 'subtitle'] });
    assert.equal(JSON.stringify(audit).includes('Public text'), false);
    assert.equal(JSON.stringify(audit).includes('private-password'), false);
    assert.throws(() => saveDesignerTextPatch(manager.id, b.id, { name: 'Forbidden' }), DesignerSaveForbidden);
    assert.throws(() => saveDesignerTextPatch(manager.id, a.id, { name: 'No', wifiPassword: 'attack' }), InvalidDesignerPatch);
    assert.equal(db.getPropertyById(a.id)!.name, 'A');
    assert.deepEqual(db.getPropertyById(b.id), beforeB);

    // If audit cannot be written, rollback includes property and normalized lists.
    connection.exec("CREATE TRIGGER reject_designer_audit BEFORE INSERT ON audit_logs WHEN NEW.action = 'DESIGNER_UPDATE' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
    assert.throws(() => saveDesignerTextPatch(manager.id, a.id, { subtitle: 'must roll back', amenities: [{ id: 'pool', icon: 'pool', title: 'Pool', subtitle: '' }] }), /audit unavailable/);
    assert.deepEqual(db.getPropertyById(a.id), saved);
    connection.exec('DROP TRIGGER reject_designer_audit');

    connection.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(manager.id);
    assert.throws(() => saveDesignerTextPatch(manager.id, a.id, { name: 'No' }), DesignerSaveForbidden);
    connection.prepare("UPDATE users SET is_active = 1, role = 'manager' WHERE id = ?").run(manager.id);
    assert.throws(() => saveDesignerTextPatch(manager.id, a.id, { name: 'No' }), DesignerSaveForbidden);
    connection.exec('PRAGMA ignore_check_constraints = ON');
    try { connection.prepare("UPDATE users SET role = 'designer', property_id = ? WHERE id = ?").run(b.id, manager.id); }
    finally { connection.exec('PRAGMA ignore_check_constraints = OFF'); }
    assert.throws(() => saveDesignerTextPatch(manager.id, a.id, { name: 'No' }), DesignerSaveForbidden);
    connection.prepare('UPDATE properties SET archived_at = ? WHERE id = ?').run('now', b.id);
    assert.throws(() => saveDesignerTextPatch(manager.id, b.id, { name: 'No' }), DesignerSaveForbidden);
    assert.equal(db.getRecentAuditLogs(20, a.id).filter(entry => entry.action === 'DESIGNER_UPDATE').length, 1);
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
