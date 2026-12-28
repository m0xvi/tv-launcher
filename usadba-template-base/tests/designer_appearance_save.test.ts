import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-appearance-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-appearance-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-appearance-password';
const db = await import('../server/db');
const { projectDesignerView } = await import('../server/designerView');
const { saveDesignerTextPatch, DesignerSaveConflict, DesignerSaveForbidden } = await import('../server/designerSave');
const { InvalidDesignerPatch } = await import('../server/designerPatch');

test('designer geometry preserves hidden resources, other settings, scope and conflicts', () => {
  try {
    const a = db.addProperty({ name: 'A', type: 'hotel' }); const b = db.addProperty({ name: 'B', type: 'hotel' });
    const person = db.createUser({ email: 'appearance@invalid.test', name: 'User', password: 'test-password-123', role: 'manager', propertyId: a.id });
    const conn = db.getDb();
    const image = db.createMediaAsset({ propertyId: a.id, roomId: null, category: 'other', filename: 'ornament.png', mimeType: 'image/png', sizeBytes: 4, isPrivate: false });
    const font1 = 'font-0123456789abcdef0123456789abcdef'; const font2 = 'font-fedcba9876543210fedcba9876543210';
    for (const id of [font1, font2]) conn.prepare('INSERT INTO tv_fonts VALUES (?, ?, ?, ?, ?)').run(id, a.id, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
    const current = { version: 1 as const, elements: { heading: { fontSize: 48 } }, ornamentStyle: 'custom' as const, ornamentImageId: image.id, customFonts: { body: font1 } };
    db.updateProperty(a.id, { tvAppearance: current, wifiPassword: 'secret-wifi' });
    conn.exec('PRAGMA ignore_check_constraints = ON');
    try { conn.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(person.id); }
    finally { conn.exec('PRAGMA ignore_check_constraints = OFF'); }
    const baseline = projectDesignerView(db.getPropertyById(a.id)!).tvAppearance;
    assert.ok(baseline);
    assert.doesNotMatch(JSON.stringify(baseline), /ornamentImageId|customFonts/);
    // Manager changes a hidden selection while the designer edits visible geometry.
    db.updateProperty(a.id, { tvAppearance: { ...current, customFonts: { body: font2 } } });
    const visibleEdit = { ...baseline, elements: { heading: { fontSize: 60, offsetX: 4 } } };
    const result = saveDesignerTextPatch(person.id, a.id, { tvAppearance: visibleEdit }, { tvAppearance: baseline });
    assert.equal(result.tvAppearance!.elements.heading!.fontSize, 60);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(`${font2}|${image.id}|secret-wifi`));
    const saved = db.getPropertyById(a.id)!;
    assert.equal(saved.tvAppearance!.ornamentImageId, image.id);
    assert.equal(saved.tvAppearance!.customFonts!.body, font2);
    assert.equal(saved.tvAppearance!.elements.heading!.offsetX, 4);
    assert.equal(saved.wifiPassword, 'secret-wifi');
    assert.equal(db.getPropertyById(b.id)!.tvAppearance, null);
    assert.throws(() => saveDesignerTextPatch(person.id, a.id, { tvAppearance: null }, { tvAppearance: result.tvAppearance }), InvalidDesignerPatch);
    assert.throws(() => saveDesignerTextPatch(person.id, a.id, { tvAppearance: { ...visibleEdit, ornamentImageId: image.id } }, { tvAppearance: result.tvAppearance }), InvalidDesignerPatch);
    assert.throws(() => saveDesignerTextPatch(person.id, a.id, { tvAppearance: { ...visibleEdit, customFonts: { body: font1 } } }, { tvAppearance: result.tvAppearance }), InvalidDesignerPatch);
    assert.throws(() => saveDesignerTextPatch(person.id, a.id, { tvAppearance: visibleEdit }, { tvAppearance: baseline }), DesignerSaveConflict);
    assert.throws(() => saveDesignerTextPatch(person.id, b.id, { tvAppearance: null }, { tvAppearance: null }), DesignerSaveForbidden);
    assert.deepEqual(db.getPropertyById(a.id), saved);
    // Reset is allowed when no protected reference exists, but cannot select a missing custom image.
    db.updateProperty(a.id, { tvAppearance: { version: 1, elements: { heading: { fontSize: 42 } }, customFonts: {} } });
    const resetBaseline = projectDesignerView(db.getPropertyById(a.id)!).tvAppearance;
    assert.throws(() => saveDesignerTextPatch(person.id, a.id, { tvAppearance: { version: 1, elements: {}, ornamentStyle: 'custom' } }, { tvAppearance: resetBaseline }), InvalidDesignerPatch);
    assert.equal(saveDesignerTextPatch(person.id, a.id, { tvAppearance: null }, { tvAppearance: resetBaseline }).tvAppearance, null);
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
