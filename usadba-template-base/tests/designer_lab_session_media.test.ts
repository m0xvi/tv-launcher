import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-lab-media-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-lab-media-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-bootstrap-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { createLabDesignerSessionRouter } = await import('../experiments/designer-session-router');
const { createLabDesignerSessionMediaRouter } = await import('../experiments/designer-session-media-router');
const { reencodeUploadedImage } = await import('../server/images');
const { issueUserToken } = await import('../server/auth');
const { createDesignerMediaRouter } = await import('../server/designerMediaRouter');
const { verifyLabDesignerSession } = await import('../experiments/designer-session-service');

const headers = (token: string) => ({ Authorization: `Bearer ${token}` });
test('lab media checks the specific session during upload, selection and delivery', async () => {
  const own = db.addProperty({ name: 'Own', type: 'hotel' }); const foreign = db.addProperty({ name: 'Foreign', type: 'hotel' });
  db.updateProperty(own.id, { wifiPassword: 'PRIVATE-WIFI' });
  const manager = db.createUser({ email: 'media-manager@invalid.test', name: 'Manager', password: 'manager-password-123', role: 'manager', propertyId: own.id });
  const conn = db.getDb(); conn.exec('BEGIN IMMEDIATE');
  try {
    conn.exec(fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8'));
    conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')");
    conn.exec(fs.readFileSync(path.resolve('experiments/designer-session-schema-candidate.sql'), 'utf8')); conn.exec('COMMIT');
  } catch (error) { conn.exec('ROLLBACK'); throw error; }
  const user = createDesignerAccount(manager.id, own.id, { email: 'media-designer@invalid.test', name: 'Designer', password: 'designer-password-123' });
  const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: '#aabbcc' } }).png().withMetadata().toBuffer();
  let decoding = false; let decodeStarted: (() => void) | undefined; let decodeResume: (() => void) | undefined;
  let deliveryStarted: (() => void) | undefined; let deliveryResume: (() => void) | undefined;
  let bodyStarted: (() => void) | undefined; const deliveries: string[] = [];
  const app = express();
  let denyInsideTransaction = false;
  app.use('/guard-test', express.json(), createDesignerMediaRouter(reencodeUploadedImage, async () => { throw new Error('must not publish'); }, req => {
    if (denyInsideTransaction && conn.isTransaction) return null;
    const h = req.headers.authorization || '';
    return verifyLabDesignerSession(conn, h.startsWith('Bearer ') ? h.slice(7).trim() : '');
  }));
  app.use((req, _, next) => { if (req.method === 'PUT') req.once('data', () => bodyStarted?.()); next(); });
  app.use('/lab/auth', createLabDesignerSessionRouter());
  app.use('/lab/media', createLabDesignerSessionMediaRouter(async propertyId => {
    assert.equal(conn.isTransaction, false); deliveries.push(propertyId);
    if (deliveryStarted) { deliveryStarted(); await new Promise<void>(resolve => { deliveryResume = resolve; }); }
  }, async (filePath, kind) => {
    if (decoding) { decodeStarted?.(); await new Promise<void>(resolve => { decodeResume = resolve; }); }
    return reencodeUploadedImage(filePath, kind);
  }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = async () => {
    const res = await fetch(`${base}/lab/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: user.email, password: 'designer-password-123' }) });
    assert.equal(res.status, 200); return (await res.json() as { token: string }).token;
  };
  const logout = (token: string) => fetch(`${base}/lab/auth/logout`, { method: 'POST', headers: headers(token) });
  const form = () => { const data = new FormData(); data.set('image', new Blob([Uint8Array.from(png)], { type: 'image/png' }), '../../secret.png'); return data; };
  const upload = (token: string) => fetch(`${base}/lab/media/images/logo`, { method: 'POST', headers: headers(token), body: form() });
  const get = (url: string, token: string) => fetch(`${base}/lab/media/${url}`, { headers: headers(token) });
  const select = (token: string, assetId: string, expected: unknown) => fetch(`${base}/lab/media/selection/logo`, { method: 'PUT', headers: { ...headers(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ assetId, expected }) });
  try {
    const token = await login(); const second = await login();
    assert.equal((await get('images/logo', issueUserToken({ ...manager, id: user.id }))).status, 401);
    const uploaded = await upload(token); assert.equal(uploaded.status, 201);
    const asset = await uploaded.json() as { id: string; mime: string }; assert.equal(asset.mime, 'image/png');
    const row = db.getMediaAssetById(asset.id)!; assert.equal(row.propertyId, own.id); assert.equal(row.isPrivate, false); assert.doesNotMatch(row.filename, /secret|\.\./);
    assert.equal((await sharp(path.join(process.env.UPLOADS_DIR!, row.filename)).metadata()).exif, undefined);
    assert.equal((await get(`images/logo/${asset.id}`, token)).status, 200);
    const foreignImage = db.createMediaAsset({ propertyId: foreign.id, roomId: null, category: 'logo', filename: 'foreign.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: false });
    assert.equal((await get(`images/logo/${foreignImage.id}`, token)).status, 404);
    const initial = (await (await get('selection/logo', token)).json() as { selection: unknown }).selection;
    denyInsideTransaction = true;
    const guardSelection = await fetch(`${base}/guard-test/selection/logo`, { method: 'PUT', headers: { ...headers(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ assetId: asset.id, expected: initial }) });
    assert.equal(guardSelection.status, 401, 'selection must check session inside write transaction');
    const guardUploadFiles = fs.readdirSync(process.env.UPLOADS_DIR!).sort();
    const guardUpload = await fetch(`${base}/guard-test/images/logo`, { method: 'POST', headers: headers(token), body: form() });
    assert.equal(guardUpload.status, 401, 'upload must check session inside write transaction');
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), guardUploadFiles);
    denyInsideTransaction = false;
    assert.equal((await select(token, foreignImage.id, initial)).status, 400);
    assert.equal((await select(token, asset.id, initial)).status, 200); assert.deepEqual(deliveries, [own.id]);
    assert.equal((await select(token, asset.id, initial)).status, 409);
    assert.equal(db.getPropertyById(own.id)!.wifiPassword, 'PRIVATE-WIFI');
    const before = fs.readdirSync(process.env.UPLOADS_DIR!).sort();
    decoding = true; const ready = new Promise<void>(resolve => { decodeStarted = resolve; });
    const pending = upload(token); await ready;
    assert.equal((await logout(token)).status, 204); decodeResume!();
    assert.equal((await pending).status, 401); assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), before);
    assert.equal((await get('images/logo', token)).status, 401);
    assert.equal((await get('images/logo', second)).status, 200, 'other session remains valid');
    decoding = false;
    const third = await login();
    const readyDelivery = new Promise<void>(resolve => { deliveryStarted = resolve; });
    const duringDelivery = select(third, asset.id, { kind: 'asset', id: asset.id }); await readyDelivery;
    assert.equal((await logout(third)).status, 204); deliveryResume!();
    const deliveryResponse = await duringDelivery; assert.equal(deliveryResponse.status, 401); assert.doesNotMatch(await deliveryResponse.text(), new RegExp(asset.id));
    assert.equal(db.getPropertyById(own.id)!.logoUrl, `/api/media/${asset.id}`, 'already committed selection remains');
    deliveryStarted = undefined; deliveryResume = undefined;
    const arrived = new Promise<void>(resolve => { bodyStarted = resolve; });
    const request = http.request(`${base}/lab/media/selection/logo`, { method: 'PUT', headers: { ...headers(second), 'Content-Type': 'application/json' } });
    const finished = new Promise<number>((resolve, reject) => { request.on('error', reject); request.on('response', res => { res.resume(); res.on('end', () => resolve(res.statusCode!)); res.on('error', reject); }); });
    request.write('{"assetId":'); await arrived;
    assert.equal((await logout(second)).status, 204);
    request.end(`${JSON.stringify(asset.id)},"expected":{"kind":"asset","id":${JSON.stringify(asset.id)}}}`);
    assert.equal(await finished, 401, 'logout while body arrives prevents selection transaction');
    assert.deepEqual(deliveries, [own.id, own.id]);
    const audit = db.getRecentAuditLogs(30, own.id).filter(entry => entry.action.startsWith('DESIGNER_IMAGE_'));
    assert.equal(audit.filter(entry => entry.action === 'DESIGNER_IMAGE_UPLOADED').length, 1);
    assert.equal(audit.filter(entry => entry.action === 'DESIGNER_IMAGE_SELECTED').length, 2);
    assert.doesNotMatch(JSON.stringify(audit), /PRIVATE-WIFI|secret\.png|dls_/);
  } finally {
    decodeResume?.(); deliveryResume?.(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
