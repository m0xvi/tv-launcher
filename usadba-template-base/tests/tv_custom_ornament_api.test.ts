import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-ornament-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'ornament-isolation-test-jwt-secret-0123456789';
process.env.DEFAULT_ADMIN_PASSWORD = 'ornament-test-bootstrap-password';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createApp } = await import('../server/index');

test('raster ornament upload is property-scoped, reencoded and requires manager to save', async () => {
  const a = db.addProperty({ name: 'A', type: 'hotel' });
  const b = db.addProperty({ name: 'B', type: 'hotel' });
  const token = issueUserToken(db.createUser({ email: 'ornament-manager@example.test', name: 'Manager', password: 'password-12345', role: 'manager', propertyId: a.id }));
  const desk = issueUserToken(db.createUser({ email: 'ornament-desk@example.test', name: 'Desk', password: 'password-12345', role: 'receptionist', propertyId: a.id }));
  const server = createApp().app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  async function upload(bytes: Buffer, type: string, propertyId: string) {
    const form = new FormData(); form.append('propertyId', propertyId); form.append('category', 'other');
    form.append('file', new Blob([new Uint8Array(bytes)], { type }), 'ornament.png');
    return fetch(`${base}/api/admin/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  }
  async function save(propertyId: string, assetId: string, credential = token) {
    return fetch(`${base}/api/admin/properties/${propertyId}`, { method: 'PUT', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ tvAppearance: { version: 1, elements: {}, ornamentStyle: 'custom', ornamentImageId: assetId } }) });
  }
  try {
    const png = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 0.4 } } }).png().toBuffer();
    assert.equal((await upload(Buffer.from('<svg onload="alert(1)"/>'), 'image/png', a.id)).status, 400);
    assert.equal((await upload(png, 'image/png', b.id)).status, 404);
    const response = await upload(png, 'image/png', a.id);
    assert.equal(response.status, 200);
    const { assetId, url } = await response.json() as { assetId: string; url: string };
    assert.match(assetId, /^med-[a-z0-9]+-[a-z0-9]+$/);
    const served = await fetch(base + url);
    assert.equal(served.status, 200);
    const metadata = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
    assert.equal(metadata.format, 'png'); assert.equal(metadata.hasAlpha, true);
    assert.equal((await save(a.id, assetId, desk)).status, 403);
    assert.equal((await save(a.id, 'med-missing-1234')).status, 400);
    const privateAsset = db.createMediaAsset({ propertyId: a.id, roomId: null, category: 'other', filename: 'private.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: true });
    assert.equal((await save(a.id, privateAsset.id)).status, 400);
    const foreignAsset = db.createMediaAsset({ propertyId: b.id, roomId: null, category: 'other', filename: 'foreign.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: false });
    assert.equal((await save(a.id, foreignAsset.id)).status, 400);
    db.deleteMediaAssetFile(assetId);
    assert.equal((await save(a.id, assetId)).status, 400);
    const second = await upload(png, 'image/png', a.id);
    const replacement = (await second.json() as { assetId: string }).assetId;
    const wrongCategory = db.createMediaAsset({ propertyId: a.id, roomId: null, category: 'logo', filename: 'logo.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: false });
    assert.equal((await save(a.id, wrongCategory.id)).status, 400);
    assert.equal((await save(b.id, replacement)).status, 403);
    assert.equal((await save(a.id, replacement)).status, 200);
    assert.equal(db.getPropertyById(a.id)?.tvAppearance?.ornamentImageId, replacement);
    assert.equal(db.getPropertyById(b.id)?.tvAppearance, null);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
