import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-select-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-select-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-select-password';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createDesignerMediaRouter } = await import('../server/designerMediaRouter');
const { reencodeUploadedImage } = await import('../server/images');

test('image selections are authorized, preserve settings, handle conflicts and publish after commit', async () => {
  const a = db.addProperty({ name: 'A', type: 'hotel' }); const b = db.addProperty({ name: 'B', type: 'hotel' });
  const user = db.createUser({ email: 'select@invalid.test', name: 'Designer', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const manager = db.createUser({ email: 'select-manager@invalid.test', name: 'Manager', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const token = issueUserToken(user); const managerToken = issueUserToken(manager); const conn = db.getDb();
  conn.exec('PRAGMA ignore_check_constraints = ON');
  try { conn.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(user.id); }
  finally { conn.exec('PRAGMA ignore_check_constraints = OFF'); }
  const make = (category: 'logo' | 'background' | 'other' | 'guest_photo', propertyId = a.id, privateImage = false, disk = true) => {
    const filename = `${Math.random().toString(36).slice(2)}.png`;
    if (disk) fs.writeFileSync(path.join(process.env.UPLOADS_DIR!, filename), 'synthetic file');
    return db.createMediaAsset({ propertyId, roomId: null, category, filename, mimeType: 'image/png', sizeBytes: 14, isPrivate: privateImage });
  };
  const background = make('background'); const second = make('background'); const logo = make('logo'); const ornament = make('other');
  const foreign = make('background', b.id); const privateImage = make('background', a.id, true);
  const guest = make('guest_photo'); const missing = make('background', a.id, false, false);
  const symlink = make('background', a.id, false, false);
  fs.symlinkSync(path.join(process.env.UPLOADS_DIR!, background.filename), path.join(process.env.UPLOADS_DIR!, symlink.filename));
  const room = db.addRoom(a.id, 'Room', '7')!;
  const roomImage = db.createMediaAsset({ propertyId: a.id, roomId: room.id, category: 'background', filename: background.filename, mimeType: 'image/png', sizeBytes: 14, isPrivate: false });
  const app = express(); app.use(express.json()); const delivery: string[] = []; let fail = false; let waiting: (() => void) | undefined; let signal: (() => void) | undefined;
  app.use('/api/designer', createDesignerMediaRouter(reencodeUploadedImage, async propertyId => {
    assert.equal(conn.isTransaction, false); delivery.push(propertyId);
    if (signal) { signal(); await new Promise<void>(resolve => { waiting = resolve; }); }
    if (fail) throw new Error('delivery failed');
  }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/designer/selection`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const get = async (target: string) => fetch(`${base}/${target}`, { headers });
  const put = (target: string, assetId: string, expected: unknown, extra: object = {}) => fetch(`${base}/${target}`, { method: 'PUT', headers, body: JSON.stringify({ assetId, expected, ...extra }) });
  try {
    db.updateProperty(a.id, { wifiPassword: 'secret-wifi', whatsappContact: 'secret-contact' });
    assert.equal((await fetch(`${base}/welcome`)).status, 401);
    assert.equal((await fetch(`${base}/welcome`, { headers: { Authorization: `Bearer ${managerToken}` } })).status, 401);
    const initialResponse = await get('welcome'); assert.equal(initialResponse.status, 200); assert.equal(initialResponse.headers.get('cache-control'), 'no-store');
    const initial = (await initialResponse.json() as { selection: unknown }).selection;
    for (const bad of [foreign.id, privateImage.id, guest.id, missing.id, symlink.id, roomImage.id, logo.id]) assert.equal((await put('welcome', bad, initial)).status, 400);
    assert.equal((await put('welcome', background.id, initial, { propertyId: b.id })).status, 400);
    assert.equal(delivery.length, 0);
    const preservedTables = ['guest_guide_content', 'wifi_configurations', 'amenities', 'house_rules', 'checkout_checklist_items'];
    const rawRows = () => preservedTables.map(table => conn.prepare(`SELECT * FROM ${table} WHERE property_id = ? ORDER BY rowid`).all(a.id));
    const beforeImageSelection = rawRows();
    const selected = await put('welcome', background.id, initial); assert.equal(selected.status, 200);
    assert.deepEqual(rawRows(), beforeImageSelection, 'image selection does not rewrite unrelated rows');
    assert.deepEqual(await selected.json(), { selection: { kind: 'asset', id: background.id }, liveUpdate: 'requested' });
    assert.equal(db.getPropertyById(a.id)!.defaultWelcomeImage, `/api/media/${background.id}`);
    assert.equal(db.getPropertyById(a.id)!.wifiPassword, 'secret-wifi'); assert.equal(db.getPropertyById(b.id)!.name, 'B');
    assert.equal((await put('welcome', second.id, initial)).status, 409); assert.deepEqual(delivery, [a.id]);
    const logoInitial = (await (await get('logo')).json() as { selection: unknown }).selection;
    fail = true; const logoResponse = await put('logo', logo.id, logoInitial);
    assert.equal(logoResponse.status, 200); assert.equal((await logoResponse.json() as { liveUpdate: string }).liveUpdate, 'failed');
    assert.equal(db.getPropertyById(a.id)!.logoUrl, `/api/media/${logo.id}`); fail = false;
    const font = 'font-0123456789abcdef0123456789abcdef';
    conn.prepare('INSERT INTO tv_fonts VALUES (?, ?, ?, ?, ?)').run(font, a.id, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
    db.updateProperty(a.id, { tvAppearance: { version: 1, elements: { heading: { fontSize: 60 } }, customFonts: { body: font }, ornamentStyle: 'simple' } });
    const ornamentInitial = (await (await get('ornament')).json() as { selection: unknown }).selection;
    assert.deepEqual(ornamentInitial, { kind: 'style', style: 'simple' });
    assert.equal((await put('ornament', ornament.id, ornamentInitial)).status, 200);
    const after = db.getPropertyById(a.id)!;
    assert.equal(after.tvAppearance!.customFonts!.body, font); assert.equal(after.tvAppearance!.elements.heading!.fontSize, 60);
    assert.equal(after.tvAppearance!.ornamentImageId, ornament.id); assert.equal(after.tvAppearance!.ornamentStyle, 'custom');
    conn.exec("CREATE TRIGGER deny_selection BEFORE INSERT ON audit_logs WHEN NEW.action = 'DESIGNER_IMAGE_SELECTED' BEGIN SELECT RAISE(ABORT, 'fail'); END");
    const previous = { kind: 'asset', id: background.id };
    assert.equal((await put('welcome', second.id, previous)).status, 500);
    assert.equal(db.getPropertyById(a.id)!.defaultWelcomeImage, `/api/media/${background.id}`); conn.exec('DROP TRIGGER deny_selection');
    db.updateProperty(a.id, { defaultWelcomeImage: 'https://legacy.invalid/image?token=SECRET' });
    const legacy = await get('welcome'); assert.deepEqual(await legacy.json(), { selection: { kind: 'legacy' } });
    assert.equal((await put('welcome', second.id, { kind: 'legacy' })).status, 409);
    assert.equal(db.getPropertyById(a.id)!.defaultWelcomeImage, 'https://legacy.invalid/image?token=SECRET');
    db.updateProperty(a.id, { defaultWelcomeImage: `/api/media/${background.id}` });
    const ready = new Promise<void>(resolve => { signal = resolve; });
    const inflight = put('welcome', second.id, previous); await ready;
    conn.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(user.id); waiting!();
    const revoked = await inflight; assert.equal(revoked.status, 401);
    assert.doesNotMatch(await revoked.text(), new RegExp(second.id));
    assert.equal(db.getPropertyById(a.id)!.defaultWelcomeImage, `/api/media/${second.id}`, 'committed save remains after access revoked');
    assert.equal((await get('welcome')).status, 401);
    const logs = db.getRecentAuditLogs(30, a.id).filter(log => log.action === 'DESIGNER_IMAGE_SELECTED');
    assert.equal(logs.length, 4); assert.doesNotMatch(JSON.stringify(logs), /secret-wifi|secret-contact|SECRET/);
  } finally {
    waiting?.(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
