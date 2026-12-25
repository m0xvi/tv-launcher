import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-font-storage-'));
process.env.DB_PATH = path.join(tmp, 'hotel.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-font-storage-test-password';
const db = await import('../server/db');
const { storeSanitizedFont, listPropertyFonts, getPropertyFont, MAX_FONTS_PER_PROPERTY, MAX_FONT_BYTES_PER_PROPERTY } = await import('../server/fontStorage');
const { createBackup, verifyBackup, restoreBackup } = await import('../scripts/backup-lib');

const sample = (size = 16, mime: 'font/ttf' | 'font/otf' = 'font/ttf') => {
  const data = Buffer.alloc(size); data.write(mime === 'font/ttf' ? '00010000' : '4f54544f', 0, 'hex');
  return { ok: true as const, data, mime };
};

test('font storage isolates hotels, enforces quotas and is included in database backup', () => {
  try {
    const a = db.addProperty({ name: 'Font hotel A', type: 'hotel' });
    const b = db.addProperty({ name: 'Font hotel B', type: 'hotel' });
    const c = db.addProperty({ name: 'Font hotel C', type: 'hotel' });
    const first = storeSanitizedFont(a.id, sample());
    assert.match(first.id, /^font-[0-9a-f]{32}$/);
    assert.equal(first.size, 16);
    assert.deepEqual(getPropertyFont(a.id, first.id)?.data, sample().data);
    assert.equal(getPropertyFont(b.id, first.id), null);
    assert.deepEqual(listPropertyFonts(b.id), []);
    assert.equal('data' in listPropertyFonts(a.id)[0], false);
    for (let i = 1; i < MAX_FONTS_PER_PROPERTY; i++) storeSanitizedFont(a.id, sample(16, 'font/otf'));
    assert.throws(() => storeSanitizedFont(a.id, sample()), /quota/i);
    assert.equal(listPropertyFonts(a.id).length, MAX_FONTS_PER_PROPERTY);
    assert.equal(listPropertyFonts(b.id).length, 0);
    storeSanitizedFont(b.id, sample(MAX_FONT_BYTES_PER_PROPERTY / 2));
    storeSanitizedFont(b.id, sample(MAX_FONT_BYTES_PER_PROPERTY / 2));
    assert.throws(() => storeSanitizedFont(b.id, sample()), /quota/i);
    assert.throws(() => storeSanitizedFont('missing', sample()), /not found/i);
    assert.throws(() => storeSanitizedFont(c.id, { ...sample(), mime: 'font/otf' }), /invalid/i);
    assert.throws(() => storeSanitizedFont(c.id, { ...sample(), data: Buffer.alloc(9 * 1024 * 1024) }), /invalid/i);
    assert.throws(() => db.getDb().prepare('INSERT INTO tv_fonts VALUES (?, ?, ?, ?, ?)').run('bad', c.id, 'font/ttf', Buffer.alloc(16), new Date().toISOString()));
    assert.deepEqual(listPropertyFonts(c.id), []);
    db.resetDbConnection();
    assert.deepEqual(getPropertyFont(a.id, first.id)?.data, sample().data);
    const backup = createBackup({ dbPath: process.env.DB_PATH!, uploadsDir: process.env.UPLOADS_DIR!, backupDir: path.join(tmp, 'backups') });
    assert.equal(backup.manifest.rowCounts.tv_fonts, 5);
    assert.equal(verifyBackup(backup.dir).integrity, 'ok');
    const snapshot = new DatabaseSync(path.join(backup.dir, 'hotel-tv.db'), { readOnly: true });
    try {
      const saved = snapshot.prepare('SELECT data FROM tv_fonts WHERE id = ?').get(first.id) as { data: Uint8Array };
      assert.deepEqual(Buffer.from(saved.data), sample().data);
    } finally { snapshot.close(); }
    const restoredPath = path.join(tmp, 'restored.db');
    restoreBackup({ from: backup.dir, dbPath: restoredPath, uploadsDir: path.join(tmp, 'restored-uploads') });
    const restored = new DatabaseSync(restoredPath, { readOnly: true });
    try {
      const row = restored.prepare('SELECT data FROM tv_fonts WHERE property_id = ? AND id = ?').get(a.id, first.id) as { data: Uint8Array };
      assert.deepEqual(Buffer.from(row.data), sample().data);
    } finally { restored.close(); }
    db.archiveProperty(a.id);
    db.deletePropertyPermanently(a.id, a.name);
    assert.equal(listPropertyFonts(a.id).length, 0);
    assert.equal(listPropertyFonts(b.id).length, 2);
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
