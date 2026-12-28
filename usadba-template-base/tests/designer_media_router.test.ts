import { assignTestDesigner } from './helpers/designerFixture';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-media-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-media-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-media-password';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createDesignerMediaRouter } = await import('../server/designerMediaRouter');
const { reencodeUploadedImage } = await import('../server/images');

test('test-only designer media uploads are sanitized, scoped, audited and revoked safely', async () => {
  const a = db.addProperty({ name: 'A', type: 'hotel' }); const b = db.addProperty({ name: 'B', type: 'hotel' });
  const room = db.addRoom(a.id, 'Room', '1')!;
  const user = db.createUser({ email: 'media@invalid.test', name: 'Designer', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const token = issueUserToken(user); const managerToken = issueUserToken(manager); const conn = db.getDb();
  assignTestDesigner(conn, user.id);
  const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: '#aabbcc' } }).png().withMetadata().toBuffer();
  const file = () => new Blob([Uint8Array.from(png)], { type: 'image/png' });
  let paused = false; let resume: (() => void) | undefined; let signal: (() => void) | undefined;
  const app = express(); app.use(express.json());
  app.use('/api/designer', createDesignerMediaRouter(async (filePath, kind) => {
    if (paused) { signal?.(); await new Promise<void>(resolve => { resume = resolve; }); }
    return reencodeUploadedImage(filePath, kind);
  }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/designer/images`;
  const auth = { Authorization: `Bearer ${token}` };
  const form = (image = file()) => { const data = new FormData(); data.set('image', image, '../../secret.png'); return data; };
  const post = (purpose = 'ornament', data = form(), headers: Record<string, string> = auth) => fetch(`${base}/${purpose}`, { method: 'POST', headers, body: data });
  try {
    assert.equal((await post('ornament', form(), {})).status, 401);
    assert.equal((await post('ornament', form(), { Authorization: `Bearer ${managerToken}` })).status, 401);
    assert.equal((await post('guest_photo')).status, 400);
    assert.equal((await post('ornament', form(new Blob(['not an image'], { type: 'image/png' })))).status, 400);
    assert.equal((await post('ornament', form(new Blob([Uint8Array.from(png)], { type: 'image/jpeg' })))).status, 400);
    const spoof = form(); spoof.set('propertyId', b.id); assert.equal((await post('ornament', spoof)).status, 400);
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!), []);
    const created = await post(); assert.equal(created.status, 201); assert.equal(created.headers.get('cache-control'), 'no-store');
    const asset = await created.json() as { id: string; mime: string; url: string };
    assert.equal(asset.mime, 'image/png'); assert.equal(asset.url, `/api/media/${asset.id}`);
    const row = db.getMediaAssetById(asset.id)!; assert.equal(row.propertyId, a.id); assert.equal(row.roomId, null); assert.equal(row.category, 'other'); assert.equal(row.isPrivate, false);
    assert.doesNotMatch(row.filename, /secret|\.\./);
    const meta = await sharp(path.join(process.env.UPLOADS_DIR!, row.filename)).metadata();
    assert.equal(meta.width, 3); assert.equal(meta.height, 3); assert.equal(meta.exif, undefined);
    assert.equal((await fetch(`${base}/ornament/${asset.id}`, { headers: auth })).status, 200);
    assert.equal((await fetch(`${base}/logo/${asset.id}`, { headers: auth })).status, 404);
    const foreign = db.createMediaAsset({ propertyId: b.id, roomId: null, category: 'other', filename: 'other.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: false });
    const roomImage = db.createMediaAsset({ propertyId: a.id, roomId: room.id, category: 'other', filename: 'room.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: false });
    const privateImage = db.createMediaAsset({ propertyId: a.id, roomId: null, category: 'other', filename: 'private.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: true });
    const guest = db.createMediaAsset({ propertyId: a.id, roomId: null, category: 'guest_photo', filename: 'guest.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: false });
    for (const hidden of [foreign, roomImage, privateImage, guest]) assert.equal((await fetch(`${base}/ornament/${hidden.id}`, { headers: auth })).status, 404);
    const list = await (await fetch(`${base}/ornament`, { headers: auth })).json() as { images: Array<{ id: string }> };
    assert.deepEqual(list.images.map(item => item.id), [asset.id]);
    const logs = db.getRecentAuditLogs(20, a.id).filter(entry => entry.action === 'DESIGNER_IMAGE_UPLOADED');
    assert.equal(logs.length, 1); assert.doesNotMatch(JSON.stringify(logs), /secret\.png|other\.png/);
    const snapshot = fs.readdirSync(process.env.UPLOADS_DIR!).sort();
    // If audit fails the DB row and new image are both removed.
    conn.exec("CREATE TRIGGER deny_image_audit BEFORE INSERT ON audit_logs WHEN NEW.action = 'DESIGNER_IMAGE_UPLOADED' BEGIN SELECT RAISE(ABORT, 'fail'); END");
    assert.equal((await post()).status, 400);
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), snapshot);
    conn.exec('DROP TRIGGER deny_image_audit');
    conn.prepare('UPDATE media_assets SET size_bytes = ? WHERE id = ?').run(200 * 1024 * 1024, asset.id);
    assert.equal((await post()).status, 400, 'quota denies upload without leaving an output file');
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), snapshot);
    conn.prepare('UPDATE media_assets SET size_bytes = ? WHERE id = ?').run(row.sizeBytes, asset.id);
    assert.equal((await post('ornament', form(new Blob([new Uint8Array(8 * 1024 * 1024 + 1)], { type: 'image/png' })))).status, 400);
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), snapshot);
    // Revoke after upload bytes, while decoding is still pending.
    paused = true; const ready = new Promise<void>(resolve => { signal = resolve; });
    const pending = post(); await ready;
    conn.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(user.id); resume!();
    assert.equal((await pending).status, 401);
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), snapshot);
    assert.equal((await fetch(`${base}/ornament`, { headers: auth })).status, 401);
    conn.prepare('UPDATE users SET is_active = 1, property_id = ? WHERE id = ?').run(a.id, user.id);
    const membership = conn.prepare('SELECT * FROM property_memberships WHERE user_id = ?').get(user.id) as { id: string; user_id: string; property_id: string; role_id: string; created_at: string };
    const readyMembership = new Promise<void>(resolve => { signal = resolve; });
    const membershipUpload = post(); await readyMembership;
    conn.prepare('DELETE FROM property_memberships WHERE user_id = ?').run(user.id); resume!();
    assert.equal((await membershipUpload).status, 401, 'membership revoked during decode');
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), snapshot);
    conn.prepare('INSERT INTO property_memberships VALUES (?,?,?,?,?)').run(membership.id, membership.user_id, membership.property_id, membership.role_id, membership.created_at);
    const readyMove = new Promise<void>(resolve => { signal = resolve; });
    const moving = post(); await readyMove;
    conn.prepare('UPDATE users SET property_id = ? WHERE id = ?').run(b.id, user.id); resume!();
    assert.equal((await moving).status, 401);
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), snapshot);
    assert.equal((await fetch(`${base}/ornament/${asset.id}`, { headers: auth })).status, 401, 'membership still points to the old hotel');
    conn.prepare('UPDATE property_memberships SET property_id = ? WHERE user_id = ?').run(b.id, user.id);
    assert.equal((await fetch(`${base}/ornament/${asset.id}`, { headers: auth })).status, 404);
    conn.prepare('UPDATE properties SET archived_at = ? WHERE id = ?').run('now', b.id);
    assert.equal((await post()).status, 401);
  } finally {
    resume?.(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
