import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { backup } from 'node:sqlite';
import { test } from 'node:test';
import sharp from 'sharp';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-generation-http-'));
const filename = path.join(tmp, 'live.db'); const snapshot = path.join(tmp, 'synthetic-backup.db');
process.env.DB_PATH = filename; process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-generation-http-secret-0123456789'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-bootstrap-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { issueLabDesignerSession } = await import('../experiments/designer-session-service');
const { createGenerationLabRouter } = await import('../experiments/designer-generation-router');
const { reencodeUploadedImage } = await import('../server/images');
const { issueUserToken } = await import('../server/auth');
const { createApp } = await import('../server/index');
const G1 = 'gen_11111111111111111111111111111111'; const G2 = 'gen_22222222222222222222222222222222';
let generation = G1; let sourceAvailable = true;
const source = { readCurrent: () => { if (!sourceAvailable) throw new Error('offline'); return generation; } };
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
async function serve(app: express.Express, run: (base: string) => Promise<void>) {
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); }
  finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
}

test('generation-bound test API rejects restored sessions on every exposed operation', async () => {
  const own = db.addProperty({ name: 'Own', type: 'hotel' }); const foreign = db.addProperty({ name: 'Foreign', type: 'hotel' });
  db.updateProperty(own.id, { wifiPassword: 'PRIVATE-WIFI' });
  const manager = db.createUser({ email: 'generation-manager@invalid.test', name: 'Manager', password: 'manager-password-123', role: 'manager', propertyId: own.id });
  let conn = db.getDb(); conn.exec('BEGIN IMMEDIATE');
  try {
    for (const file of ['designer-role-schema-candidate.sql', 'designer-session-schema-candidate.sql', 'designer-session-generation-candidate.sql']) conn.exec(fs.readFileSync(path.resolve('experiments', file), 'utf8'));
    conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')"); conn.exec('COMMIT');
  } catch (error) { conn.exec('ROLLBACK'); throw error; }
  const designer = createDesignerAccount(manager.id, own.id, { email: 'generation-designer@invalid.test', name: 'Designer', password: 'designer-password-123' });
  let unbound: string; conn.exec('BEGIN IMMEDIATE');
  try { unbound = issueLabDesignerSession(conn, designer.id); conn.exec('COMMIT'); } catch (error) { conn.exec('ROLLBACK'); throw error; }
  const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: '#aabbcc' } }).png().toBuffer();
  let waitDecode = false; let decodeStarted: (() => void) | undefined; let resumeDecode: (() => void) | undefined;
  const deliveries: string[] = []; let changeOnDelivery: string | null = null;
  const makeApp = () => { const app = express(); app.use('/lab', createGenerationLabRouter(source, async id => { deliveries.push(id); if (changeOnDelivery) { generation = changeOnDelivery; changeOnDelivery = null; } }, async (file, kind) => {
    if (waitDecode) { decodeStarted?.(); await new Promise<void>(resolve => { resumeDecode = resolve; }); }
    return reencodeUploadedImage(file, kind);
  })); return app; };
  const login = (base: string) => fetch(`${base}/lab/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: designer.email, password: 'designer-password-123' }) });
  const form = () => { const data = new FormData(); data.set('image', new Blob([Uint8Array.from(png)], { type: 'image/png' }), 'test.png'); return data; };
  const upload = (base: string, token: string) => fetch(`${base}/lab/media/images/logo`, { method: 'POST', headers: auth(token), body: form() });
  const get = (base: string, route: string, token: string) => fetch(`${base}/lab/${route}`, { headers: auth(token) });
  const put = (base: string, route: string, token: string, body: unknown) => fetch(`${base}/lab/${route}`, { method: 'PUT', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const logout = (base: string, token: string) => fetch(`${base}/lab/logout`, { method: 'POST', headers: auth(token) });
  let oldToken = ''; let assetId = '';
  try {
    assert.throws(() => createGenerationLabRouter(null as never, async () => {}));
    await serve(makeApp(), async base => {
      assert.equal((await get(base, 'view', unbound)).status, 401, 'unbound laboratory session rejected');
      assert.equal((await get(base, 'view', issueUserToken({ ...manager, id: designer.id }))).status, 401, 'old JWT rejected');
      const response = await login(base); assert.equal(response.status, 200); oldToken = (await response.json() as { token: string }).token;
      const uploadResponse = await upload(base, oldToken); assert.equal(uploadResponse.status, 201); assetId = (await uploadResponse.json() as { id: string }).id;
      const selected = await put(base, 'media/selection/logo', oldToken, { assetId, expected: { kind: 'none' } }); assert.equal(selected.status, 200);
      assert.equal((await get(base, 'view', oldToken)).status, 200);
      await backup(db.getDb(), snapshot);
      assert.equal((await logout(base, oldToken)).status, 204);
      assert.equal((await get(base, 'view', oldToken)).status, 401);
    });
    // Synthetic test files only: stop HTTP and close SQLite before replacing the copy.
    db.resetDbConnection(); fs.rmSync(`${filename}-wal`, { force: true }); fs.rmSync(`${filename}-shm`, { force: true }); fs.copyFileSync(snapshot, filename);
    generation = G2; conn = db.getDb();
    await serve(makeApp(), async base => {
      for (const route of ['view', 'media/selection/logo', 'media/images/logo', `media/images/logo/${assetId}`]) assert.equal((await get(base, route, oldToken)).status, 401, route);
      assert.equal((await put(base, 'view', oldToken, { patch: { name: 'Unauthorized' }, expected: { name: 'Own' } })).status, 401);
      assert.equal((await put(base, 'media/selection/logo', oldToken, { assetId, expected: { kind: 'asset', id: assetId } })).status, 401);
      assert.equal((await upload(base, oldToken)).status, 401); assert.equal((await logout(base, oldToken)).status, 401);
      assert.equal((await get(base, 'view', unbound)).status, 401);
      assert.equal(db.getPropertyById(own.id)!.name, 'Own'); assert.equal(db.getPropertyById(foreign.id)!.name, 'Foreign');
      const newLogin = await login(base); assert.equal(newLogin.status, 200); const token = (await newLogin.json() as { token: string }).token;
      assert.equal((await get(base, 'view', token)).status, 200); assert.equal((await get(base, 'media/images/logo', token)).status, 200);
      assert.equal((await put(base, 'view', token, { patch: { name: 'Updated' }, expected: { name: 'Own' } })).status, 200);
      assert.equal((await put(base, 'media/selection/logo', token, { assetId, expected: { kind: 'asset', id: assetId } })).status, 200);
      sourceAvailable = false;
      assert.equal((await get(base, 'view', token)).status, 401);
      assert.equal((await upload(base, token)).status, 401);
      assert.equal((await login(base)).status, 503);
      sourceAvailable = true;
      changeOnDelivery = 'gen_33333333333333333333333333333333';
      const duringSaveDelivery = await put(base, 'view', token, { patch: { name: 'Already saved' }, expected: { name: 'Updated' } });
      assert.equal(duringSaveDelivery.status, 401); assert.doesNotMatch(await duringSaveDelivery.text(), /Already saved/);
      assert.equal(db.getPropertyById(own.id)!.name, 'Already saved', 'commit predates generation change');
      const thirdLogin = await login(base); assert.equal(thirdLogin.status, 200); const third = (await thirdLogin.json() as { token: string }).token;
      changeOnDelivery = 'gen_44444444444444444444444444444444';
      const duringImageDelivery = await put(base, 'media/selection/logo', third, { assetId, expected: { kind: 'asset', id: assetId } });
      assert.equal(duringImageDelivery.status, 401); assert.doesNotMatch(await duringImageDelivery.text(), new RegExp(assetId));
      assert.equal(db.getPropertyById(own.id)!.logoUrl, `/api/media/${assetId}`);
      const fourthLogin = await login(base); assert.equal(fourthLogin.status, 200); const fourth = (await fourthLogin.json() as { token: string }).token;
      const beforeFiles = fs.readdirSync(process.env.UPLOADS_DIR!).sort();
      waitDecode = true; const ready = new Promise<void>(resolve => { decodeStarted = resolve; });
      const pending = upload(base, fourth); await ready;
      generation = 'gen_55555555555555555555555555555555'; resumeDecode!();
      assert.equal((await pending).status, 401); assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!).sort(), beforeFiles);
      assert.equal((await get(base, 'view', fourth)).status, 401);
      assert.equal(db.getPropertyById(own.id)!.wifiPassword, 'PRIVATE-WIFI');
      assert.deepEqual(deliveries, [own.id, own.id, own.id, own.id, own.id]);
    });
    await serve(createApp().app, async base => {
      assert.equal((await fetch(`${base}/api/lab/view`)).status, 404);
    });
  } finally {
    resumeDecode?.(); db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
