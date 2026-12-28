import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-legacy-lists-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-list-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-list-bootstrap-password';
const db = await import('../server/db');
const { saveDesignerTextPatch } = await import('../server/designerSave');
const { projectStoredDesignerView } = await import('../server/designerGuideStorage');
const { InvalidDesignerPatch } = await import('../server/designerPatch');

test('each legacy normalized list is blocked independently, without rewriting other data or disclosing extra columns', () => {
  try {
    const conn = db.getDb();
    const cases = [
      { field: 'amenities', table: 'amenities', entry: [{ id: 'a', icon: 'pool', title: 'Pool', subtitle: '' }] },
      { field: 'houseRules', table: 'house_rules', entry: [{ id: 'r', icon: 'info', label: 'Rule' }] },
      { field: 'checkoutChecklist', table: 'checkout_checklist_items', entry: ['Return key'] },
    ] as const;
    const tables = cases.map(item => item.table).concat(['guest_guide_content', 'wifi_configurations']);
    for (const [i, item] of cases.entries()) {
      const hotel = db.addProperty({ name: `Hotel ${i}`, type: 'hotel' });
      const other = db.addProperty({ name: `Other ${i}`, type: 'hotel' });
      const user = db.createUser({ email: `list${i}@invalid.test`, name: 'Person', password: 'test-password-123', role: 'manager', propertyId: hotel.id });
      conn.exec('PRAGMA ignore_check_constraints = ON');
      try { conn.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(user.id); }
      finally { conn.exec('PRAGMA ignore_check_constraints = OFF'); }
      db.updateProperty(hotel.id, { [item.field]: item.entry });
      conn.prepare(`UPDATE ${item.table} SET id = ? WHERE property_id = ? AND sort_order = 0`).run(`historical-${i}`, hotel.id);
      const raw = (id: string) => tables.map(table => conn.prepare(`SELECT * FROM ${table} WHERE property_id = ? ORDER BY rowid`).all(id));
      const before = raw(hotel.id); const otherBefore = raw(other.id);
      const view = projectStoredDesignerView(db.getPropertyById(hotel.id)!);
      assert.ok(view.incompatibleLists?.includes(item.field)); assert.deepEqual(view[item.field], []);
      assert.throws(() => saveDesignerTextPatch(user.id, hotel.id, { [item.field]: [], subtitle: 'Should not save' }, { [item.field]: [], subtitle: hotel.subtitle }), InvalidDesignerPatch);
      assert.equal(db.getPropertyById(hotel.id)!.subtitle, hotel.subtitle); assert.deepEqual(raw(hotel.id), before);
      assert.equal(db.getRecentAuditLogs(30, hotel.id).filter(log => log.action === 'DESIGNER_UPDATE').length, 0);
      saveDesignerTextPatch(user.id, hotel.id, { name: `Safe ${i}` }, { name: hotel.name });
      assert.deepEqual(raw(hotel.id), before); assert.deepEqual(raw(other.id), otherBefore);
      const otherField = item.field === 'amenities' ? 'houseRules' : 'amenities';
      assert.doesNotThrow(() => saveDesignerTextPatch(user.id, hotel.id, { [otherField]: [] }, { [otherField]: view[otherField] }));
    }
    const hotel = db.addProperty({ name: 'Schema', type: 'hotel' });
    conn.exec("ALTER TABLE amenities ADD COLUMN future_private TEXT DEFAULT 'PRIVATE-FUTURE'");
    const view = projectStoredDesignerView(db.getPropertyById(hotel.id)!);
    assert.ok(view.incompatibleLists?.includes('amenities')); assert.doesNotMatch(JSON.stringify(view), /PRIVATE-FUTURE/);
    conn.exec("CREATE TRIGGER unsupported_guide_trigger AFTER DELETE ON guest_guide_content BEGIN SELECT 1; END");
    assert.equal(projectStoredDesignerView(db.getPropertyById(hotel.id)!).guideReadOnly, true);
    conn.exec('CREATE TABLE legacy_dependencies (id TEXT PRIMARY KEY, rule_id TEXT REFERENCES house_rules(id) ON DELETE CASCADE)');
    assert.ok(projectStoredDesignerView(db.getPropertyById(hotel.id)!).incompatibleLists?.includes('houseRules'));
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
