import { assignTestDesigner } from './helpers/designerFixture';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-font-selection-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-font-password';
const db = await import('../server/db');
const { readDesignerFontsInTransaction, selectDesignerFontInTransaction, DesignerFontInvalid, DesignerFontConflict, DesignerFontDenied } = await import('../server/designerFontSelection');

test('font selection is scoped, transactional and preserves other appearance fields', () => {
  const a = db.addProperty({ name: 'A', type: 'hotel' });
  const b = db.addProperty({ name: 'B', type: 'hotel' });
  const user = db.createUser({ email: 'font-designer@invalid.test', name: 'Designer', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const conn = db.getDb(); assignTestDesigner(conn, user.id);
  const mine = 'font-0123456789abcdef0123456789abcdef';
  const foreign = 'font-11111111111111111111111111111111';
  for (const [id, property] of [[mine, a.id], [foreign, b.id]]) conn.prepare('INSERT INTO tv_fonts VALUES (?, ?, ?, ?, ?)').run(id, property, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
  db.updateProperty(a.id, { tvAppearance: { version: 1, elements: { heading: { fontSize: 60 } }, ornamentStyle: 'simple' } });
  const transaction = <T,>(fn: () => T): T => { conn.exec('BEGIN IMMEDIATE'); try { const result = fn(); conn.exec('COMMIT'); return result; } catch (e) { conn.exec('ROLLBACK'); throw e; } };
  try {
    assert.deepEqual(transaction(() => readDesignerFontsInTransaction(user.id, a.id)), { body: null, display: null });
    assert.throws(() => transaction(() => selectDesignerFontInTransaction(user.id, b.id, 'body', foreign, null)), DesignerFontDenied);
    assert.throws(() => transaction(() => selectDesignerFontInTransaction(user.id, a.id, 'body', foreign, null)), DesignerFontInvalid);
    assert.deepEqual(transaction(() => selectDesignerFontInTransaction(user.id, a.id, 'body', mine, null)), { body: mine, display: null });
    assert.throws(() => transaction(() => selectDesignerFontInTransaction(user.id, a.id, 'body', null, null)), DesignerFontConflict);
    assert.deepEqual(transaction(() => selectDesignerFontInTransaction(user.id, a.id, 'display', mine, null)), { body: mine, display: mine });
    assert.deepEqual(transaction(() => selectDesignerFontInTransaction(user.id, a.id, 'body', null, mine)), { body: null, display: mine });
    const appearance = db.getPropertyById(a.id)!.tvAppearance!;
    assert.equal(appearance.elements.heading!.fontSize, 60); assert.equal(appearance.ornamentStyle, 'simple');
    assert.equal(appearance.customFonts!.display, mine);
    conn.exec("CREATE TRIGGER deny_font_audit BEFORE INSERT ON audit_logs WHEN NEW.action = 'DESIGNER_FONT_SELECTED' BEGIN SELECT RAISE(ABORT, 'fail'); END");
    assert.throws(() => transaction(() => selectDesignerFontInTransaction(user.id, a.id, 'display', null, mine)));
    assert.equal(db.getPropertyById(a.id)!.tvAppearance!.customFonts!.display, mine, 'audit failure rolls back the selection');
    conn.exec('DROP TRIGGER deny_font_audit');
    conn.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(user.id);
    assert.throws(() => transaction(() => readDesignerFontsInTransaction(user.id, a.id)), DesignerFontDenied);
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
