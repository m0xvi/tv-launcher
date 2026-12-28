import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-resources-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-resource-test-password';
process.env.JWT_SECRET = 'designer-resource-test-secret-0123456789abcdef';
const db = await import('../server/db');
const { findDesignerImage, findDesignerFont } = await import('../server/designerResources');

test('designer image and font lookups fail closed across hotel, category, privacy and lifecycle', () => {
  try {
    const a = db.addProperty({ name: 'A', type: 'hotel' });
    const b = db.addProperty({ name: 'B', type: 'hotel' });
    const room = db.addRoom(a.id, 'Room', '1')!;
    const create = (overrides: Partial<Parameters<typeof db.createMediaAsset>[0]> = {}) => db.createMediaAsset({
      propertyId: a.id, roomId: null, category: 'other', filename: 'not-returned.png', mimeType: 'image/png', sizeBytes: 10, isPrivate: false, ...overrides,
    });
    const ornament = create(); const logo = create({ category: 'logo' }); const background = create({ category: 'background' });
    const privateImage = create({ isPrivate: true }); const roomImage = create({ roomId: room.id });
    const guestImage = create({ category: 'guest_photo' }); const occasionImage = create({ category: 'occasion_photo' });
    const svg = create({ mimeType: 'image/svg+xml' }); const otherHotel = create({ propertyId: b.id });
    const deleted = create(); db.getDb().prepare('UPDATE media_assets SET deleted_at = ? WHERE id = ?').run('now', deleted.id);
    assert.deepEqual(findDesignerImage(a.id, ornament.id, 'ornament'), { id: ornament.id, mime: 'image/png', size: 10 });
    assert.equal(findDesignerImage(a.id, logo.id, 'logo')?.id, logo.id);
    assert.equal(findDesignerImage(a.id, background.id, 'background')?.id, background.id);
    for (const image of [privateImage, roomImage, guestImage, occasionImage, svg, otherHotel, deleted]) {
      assert.equal(findDesignerImage(a.id, image.id, 'ornament'), null, image.id);
    }
    assert.equal(findDesignerImage(b.id, ornament.id, 'ornament'), null);
    assert.equal(findDesignerImage(a.id, logo.id, 'ornament'), null);
    assert.equal(findDesignerImage(a.id, ornament.id, '__proto__' as 'logo'), null);
    assert.equal(findDesignerImage(a.id, 'missing', 'logo'), null);

    const fontId = 'font-0123456789abcdef0123456789abcdef';
    const bytes = Buffer.from('000100000000000000000000', 'hex');
    db.getDb().prepare('INSERT INTO tv_fonts(id, property_id, mime_type, data, created_at) VALUES (?, ?, ?, ?, ?)').run(fontId, a.id, 'font/ttf', bytes, 'now');
    assert.deepEqual(findDesignerFont(a.id, fontId), { id: fontId, mime: 'font/ttf', size: bytes.length });
    assert.equal(findDesignerFont(b.id, fontId), null);
    assert.equal(findDesignerFont(a.id, 'font-invalid'), null);
    db.getDb().prepare('UPDATE properties SET archived_at = ? WHERE id = ?').run('now', a.id);
    assert.equal(findDesignerImage(a.id, ornament.id, 'ornament'), null);
    assert.equal(findDesignerFont(a.id, fontId), null);
  } finally { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
