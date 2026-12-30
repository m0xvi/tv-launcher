import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-media-'));
process.env.DB_PATH = path.join(dir, 'test.db'); process.env.UPLOADS_DIR = path.join(dir, 'uploads');
process.env.JWT_SECRET = 'synthetic-scene-media-secret-123456789'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-scene-media-password';
const db = await import('../server/db');
const { DESIGNER_PUBLISHED_SCENES_SCHEMA } = await import('../server/designerPublishedScenes');

test('scene files survive ordinary deletion while private cleanup and property purge still work', () => {
  try {
    const a = db.addProperty({ name: 'Scene A', type: 'hotel' }); const b = db.addProperty({ name: 'Scene B', type: 'hotel' });
    const conn = db.getDb(); conn.exec(DESIGNER_PUBLISHED_SCENES_SCHEMA);
    const make = (propertyId: string, filename: string, isPrivate = false) => {
      fs.writeFileSync(path.join(process.env.UPLOADS_DIR!, filename), 'synthetic');
      return db.createMediaAsset({ propertyId, roomId: null, category: isPrivate ? 'guest_photo' : 'background', filename, mimeType: 'image/png', sizeBytes: 9, isPrivate });
    };
    const image = make(a.id, 'scene.png'); const other = make(b.id, 'other.png'); const privateImage = make(a.id, 'private.png', true);
    const scene = (id: string) => JSON.stringify({ home: { version: 1, elements: [{ id: 'image', kind: 'image', x: 0, y: 0, width: 20, height: 20, visible: true, z: 1, imageId: id }] } });
    conn.prepare('INSERT INTO designer_published_scenes VALUES (?,?)').run(a.id, scene(image.id));
    assert.equal(db.deleteMediaAssetFile(image.id), false);
    assert.equal(db.deleteMediaAssetFile(`/api/media/${image.id}`), false);
    assert.equal(db.deleteMediaAssetFile('/uploads/scene.png'), false);
    assert.ok(db.getMediaAssetById(image.id)); assert.ok(fs.existsSync(path.join(process.env.UPLOADS_DIR!, 'scene.png')));
    assert.throws(() => db.createMediaAsset({ propertyId: b.id, roomId: null, category: 'guest_photo', filename: 'scene.png', mimeType: 'image/png', sizeBytes: 9, isPrivate: true }), /published scene/);
    assert.equal(db.deleteMediaAssetFile(privateImage.id), true);
    assert.equal(db.getMediaAssetById(privateImage.id), null);
    assert.equal(fs.existsSync(path.join(process.env.UPLOADS_DIR!, 'private.png')), false);
    conn.prepare('UPDATE designer_published_scenes SET scenes_json=? WHERE property_id=?').run('{bad', a.id);
    assert.equal(db.deleteMediaAssetFile(image.id), false, 'corrupt scenes fail closed');
    assert.equal(db.deleteMediaAssetFile(other.id), true, 'a different property remains independent');
    conn.prepare('UPDATE designer_published_scenes SET scenes_json=? WHERE property_id=?').run(scene(image.id), a.id);
    db.archiveProperty(a.id);
    assert.equal(db.deleteMediaAssetFile(image.id), false, 'archiving alone does not release a scene file');
    assert.ok(db.deletePropertyPermanently(a.id, a.name));
    assert.equal(fs.existsSync(path.join(process.env.UPLOADS_DIR!, 'scene.png')), false);
    assert.equal(conn.prepare('SELECT 1 FROM designer_published_scenes WHERE property_id=?').get(a.id), undefined);
    // Legacy data may already share filenames. Deleting one hotel must not
    // unlink a different hotel's still-published image.
    const c = db.addProperty({ name: 'Scene C', type: 'hotel' });
    const firstAlias = make(c.id, 'legacy-shared.png'); const secondAlias = make(b.id, 'legacy-shared.png');
    conn.prepare('INSERT INTO designer_published_scenes VALUES (?,?)').run(b.id, scene(secondAlias.id));
    db.archiveProperty(c.id); assert.ok(db.deletePropertyPermanently(c.id, c.name));
    assert.equal(db.getMediaAssetById(firstAlias.id), null);
    assert.ok(db.getMediaAssetById(secondAlias.id)); assert.ok(fs.existsSync(path.join(process.env.UPLOADS_DIR!, 'legacy-shared.png')));
    // A pre-existing private alias is exceptional: guest-data erasure wins.
    conn.prepare("INSERT INTO media_assets(id, property_id, category, filename, mime_type, size_bytes, is_private, created_at) VALUES (?,?, 'guest_photo', ?, 'image/png', 9, 1, 'now')").run('legacy-private', b.id, 'legacy-shared.png');
    assert.equal(db.deleteMediaAssetFile('legacy-private'), true);
    assert.equal(fs.existsSync(path.join(process.env.UPLOADS_DIR!, 'legacy-shared.png')), false);
  } finally { db.resetDbConnection(); fs.rmSync(dir, { recursive: true, force: true }); }
});
