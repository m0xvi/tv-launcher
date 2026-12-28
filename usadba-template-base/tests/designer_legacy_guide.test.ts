import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { DesignerGuideEditor } from '../src/components/admin/DesignerGuideEditor';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-legacy-guide-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'legacy-designer-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-legacy-bootstrap-password';
const db = await import('../server/db');
const { saveDesignerTextPatch } = await import('../server/designerSave');
const { projectStoredDesignerView } = await import('../server/designerGuideStorage');
const { InvalidDesignerPatch } = await import('../server/designerPatch');

test('legacy guide is blocked without exposing hidden fields, and other designer writes leave raw data untouched', () => {
  try {
    const hotel = db.addProperty({ name: 'Legacy', type: 'hotel' });
    const user = db.createUser({ email: 'legacy@invalid.test', name: 'Person', password: 'test-password-123', role: 'manager', propertyId: hotel.id });
    const conn = db.getDb(); conn.exec('PRAGMA ignore_check_constraints = ON');
    try { conn.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(user.id); }
    finally { conn.exec('PRAGMA ignore_check_constraints = OFF'); }
    const historical = [{ id: 'one', title: 'Public', description: '', children: [{ id: 'two', title: 'Two', description: '', children: [{ id: 'three', title: 'Three', description: '', children: [{ id: 'four', title: 'PRIVATE-DEEP', description: '', children: [] }] }] }], privateField: 'PRIVATE-EXTRA' }];
    const rawJson = JSON.stringify(historical, null, 2);
    conn.prepare('UPDATE properties SET custom_guide_json = ? WHERE id = ?').run(rawJson, hotel.id);
    // Historical rows are not necessarily in the writer's canonical form.
    conn.prepare('UPDATE guest_guide_content SET id = ?, highlight = ? WHERE property_id = ? AND sort_order = 0').run('legacy-card-id', '', hotel.id);
    const tables = ['guest_guide_content', 'wifi_configurations', 'amenities', 'house_rules', 'checkout_checklist_items'];
    const rawRows = () => tables.map(table => conn.prepare(`SELECT * FROM ${table} WHERE property_id = ? ORDER BY rowid`).all(hotel.id));
    const before = rawRows();
    const projected = projectStoredDesignerView(db.getPropertyById(hotel.id)!);
    assert.equal(projected.guideReadOnly, true); assert.deepEqual(projected.customGuide, []); assert.deepEqual(projected.guestGuide, []);
    assert.doesNotMatch(JSON.stringify(projected), /PRIVATE-DEEP|PRIVATE-EXTRA/);
    const html = renderToStaticMarkup(createElement(DesignerGuideEditor, { view: projected, onSave: async () => ({ view: projected, liveUpdate: 'requested' }) }));
    assert.match(html, /Редактирование заблокировано/); assert.doesNotMatch(html, /<form/);
    assert.throws(() => saveDesignerTextPatch(user.id, hotel.id, { customGuide: [] }, { customGuide: [] }), InvalidDesignerPatch);
    assert.throws(() => saveDesignerTextPatch(user.id, hotel.id, { guestGuide: [] }, { guestGuide: [] }), InvalidDesignerPatch);
    assert.deepEqual(rawRows(), before);
    const changed = saveDesignerTextPatch(user.id, hotel.id, { subtitle: 'New' }, { subtitle: hotel.subtitle });
    assert.equal(changed.subtitle, 'New'); assert.deepEqual(rawRows(), before);
    assert.equal((conn.prepare('SELECT custom_guide_json FROM properties WHERE id = ?').get(hotel.id) as { custom_guide_json: string }).custom_guide_json, rawJson);
    assert.throws(() => db.updateDesignerProperty(hotel.id, { wifiPassword: 'forbidden' }), /Unsupported designer field/);
    // Unsupported custom structure and noncanonical SQL rows are independently detected.
    conn.prepare('UPDATE properties SET custom_guide_json = ? WHERE id = ?').run('[]', hotel.id);
    assert.equal(projectStoredDesignerView(db.getPropertyById(hotel.id)!).guideReadOnly, true);
    const first = db.getPropertyById(hotel.id)!.guestGuide[0];
    conn.prepare('UPDATE guest_guide_content SET id = ?, highlight = NULL WHERE property_id = ? AND sort_order = 0').run(`${hotel.id}-${first.id}`, hotel.id);
    assert.equal(projectStoredDesignerView(db.getPropertyById(hotel.id)!).guideReadOnly, undefined);
    conn.exec("ALTER TABLE guest_guide_content ADD COLUMN legacy_private TEXT DEFAULT 'PRIVATE-COLUMN'");
    assert.equal(projectStoredDesignerView(db.getPropertyById(hotel.id)!).guideReadOnly, true);
    assert.throws(() => saveDesignerTextPatch(user.id, hotel.id, { guestGuide: [] }, { guestGuide: [] }), InvalidDesignerPatch);
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
