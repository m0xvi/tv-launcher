import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-tv-scenes-'));
process.env.DB_PATH = path.join(dir, 'test.db'); process.env.UPLOADS_DIR = path.join(dir, 'uploads');
process.env.JWT_SECRET = 'synthetic-tv-scene-secret-123456789'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-tv-scene-password';
const db = await import('../server/db');
const { DESIGNER_PUBLISHED_SCENES_SCHEMA } = await import('../server/designerPublishedScenes');
const { issueDeviceToken } = await import('../server/auth');
const { createApp } = await import('../server/index');

test('TV payload includes only valid published scenes for the authorized room property', async () => {
  const a = db.addProperty({ name: 'Scene A', type: 'hotel' }); const b = db.addProperty({ name: 'Scene B', type: 'hotel' });
  const roomA = db.addRoom(a.id, 'A1', '1')!; const roomB = db.addRoom(b.id, 'B1', '1')!;
  const tokenA = issueDeviceToken(roomA.id); const tokenB = issueDeviceToken(roomB.id);
  db.registerDeviceSession({ propertyId: a.id, roomId: roomA.id, roomName: roomA.name, platform: 'smart-tv', rawToken: tokenA });
  db.registerDeviceSession({ propertyId: b.id, roomId: roomB.id, roomName: roomB.name, platform: 'smart-tv', rawToken: tokenB });
  const conn = db.getDb(); conn.exec(DESIGNER_PUBLISHED_SCENES_SCHEMA);
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR!, 'scene.png'), 'image fixture');
  const image = db.createMediaAsset({ propertyId: a.id, roomId: null, category: 'background', filename: 'scene.png', mimeType: 'image/png', sizeBytes: 13, isPrivate: false });
  const foreign = db.createMediaAsset({ propertyId: b.id, roomId: null, category: 'background', filename: 'foreign.png', mimeType: 'image/png', sizeBytes: 13, isPrivate: false });
  const scene = (imageId: string) => ({ home: { version: 1, elements: [{ id: 'title', kind: 'text', x: 1, y: 2, width: 30, height: 20, z: 1, visible: true, text: 'Welcome', imageId }] } });
  conn.prepare('INSERT INTO designer_published_scenes VALUES (?,?)').run(a.id, JSON.stringify(scene(image.id)));
  const server = createApp().app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (roomId: string, token?: string) => fetch(`${base}/api/tv/${roomId}`, { headers: token ? { 'X-Device-Token': token } : {} });
  try {
    assert.equal((await request(roomA.id)).status, 401);
    assert.equal((await request(roomB.id, tokenA)).status, 401);
    const own = await request(roomA.id, tokenA); assert.equal(own.status, 200);
    assert.deepEqual((await own.json() as {designerScenes: unknown}).designerScenes, scene(image.id));
    const other = await request(roomB.id, tokenB); assert.equal(other.status, 200);
    assert.equal((await other.json() as {designerScenes?: unknown}).designerScenes, undefined);
    conn.prepare('UPDATE designer_published_scenes SET scenes_json=? WHERE property_id=?').run(JSON.stringify(scene(foreign.id)), a.id);
    assert.equal((await (await request(roomA.id, tokenA)).json() as {designerScenes?: unknown}).designerScenes, undefined, 'cross-property image is rejected');
    conn.prepare('UPDATE designer_published_scenes SET scenes_json=? WHERE property_id=?').run('{bad', a.id);
    assert.equal((await (await request(roomA.id, tokenA)).json() as {designerScenes?: unknown}).designerScenes, undefined, 'corrupt scene does not break TV payload');
    conn.prepare('UPDATE designer_published_scenes SET scenes_json=? WHERE property_id=?').run(JSON.stringify(scene(image.id)), a.id);
    fs.unlinkSync(path.join(process.env.UPLOADS_DIR!, 'scene.png'));
    assert.equal((await (await request(roomA.id, tokenA)).json() as {designerScenes?: unknown}).designerScenes, undefined, 'missing asset is not emitted');
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
