import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-lab-http-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-lab-session-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-bootstrap-password';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { createDesignerRouter } = await import('../server/designerRouter');
const { createLabDesignerSessionRouter } = await import('../experiments/designer-session-router');
const { createApp } = await import('../server/index');
after(() => { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function serve(app: express.Express, run: (base: string) => Promise<void>) {
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); }
  finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
}
const credentials = (email: string, password: string) => JSON.stringify({ email, password });
const login = (base: string, email: string, password: string) => fetch(`${base}/lab/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: credentials(email, password) });
const headers = (token: string) => ({ Authorization: `Bearer ${token}` });

test('isolated HTTP experiment uses revocable sessions end to end without enabling existing API', async () => {
  const own = db.addProperty({ name: 'Own hotel', type: 'hotel' }); const other = db.addProperty({ name: 'Foreign hotel', type: 'hotel' });
  db.updateProperty(own.id, { wifiPassword: 'PRIVATE-WIFI', whatsappContact: 'PRIVATE-CONTACT' });
  const manager = db.createUser({ email: 'lab-manager@invalid.test', name: 'Manager', password: 'manager-password-123', role: 'manager', propertyId: own.id });
  const conn = db.getDb(); conn.exec('BEGIN IMMEDIATE');
  try {
    conn.exec(fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8'));
    conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')");
    conn.exec(fs.readFileSync(path.resolve('experiments/designer-session-schema-candidate.sql'), 'utf8')); conn.exec('COMMIT');
  } catch (error) { conn.exec('ROLLBACK'); throw error; }
  const designer = createDesignerAccount(manager.id, own.id, { email: 'lab-designer@invalid.test', name: 'Designer', password: 'designer-password-123' });
  const legacy = issueUserToken({ ...manager, id: designer.id });
  const app = express(); app.use('/lab', createLabDesignerSessionRouter()); app.use('/legacy', createDesignerRouter(async () => {}));
  await serve(app, async base => {
    assert.equal((await login(base, designer.email, 'wrong')).status, 401);
    assert.equal((await login(base, 'unknown@invalid.test', 'wrong')).status, 401);
    assert.equal((await login(base, manager.email, 'manager-password-123')).status, 401);
    assert.equal((await fetch(`${base}/lab/view`, { headers: headers(legacy) })).status, 401);
    const good = await login(base, designer.email, 'designer-password-123'); assert.equal(good.status, 200);
    assert.equal(good.headers.get('cache-control'), 'no-store'); const { token } = await good.json() as { token: string };
    assert.match(token, /^dls_/); assert.equal((await fetch(`${base}/legacy/view`, { headers: headers(token) })).status, 401);
    const view = await fetch(`${base}/lab/view`, { headers: headers(token) }); assert.equal(view.status, 200);
    const result = await view.json() as { id: string }; assert.equal(result.id, own.id);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE-WIFI|PRIVATE-CONTACT|Foreign hotel/);
    assert.equal((await fetch(`${base}/lab/view`, { method: 'PUT', headers: headers(token) })).status, 503, 'saving requires a delivery callback');
    const membership = conn.prepare('SELECT * FROM property_memberships WHERE user_id=?').get(designer.id) as { id: string; user_id: string; property_id: string; role_id: string; created_at: string };
    conn.prepare('DELETE FROM property_memberships WHERE user_id=?').run(designer.id);
    assert.equal((await fetch(`${base}/lab/view`, { headers: headers(token) })).status, 401);
    conn.prepare('INSERT INTO property_memberships VALUES (?,?,?,?,?)').run(membership.id, membership.user_id, membership.property_id, membership.role_id, membership.created_at);
    assert.equal((await fetch(`${base}/lab/view`, { headers: headers(token) })).status, 401, 'old token cannot revive');
    const relogin = await login(base, designer.email, 'designer-password-123'); assert.equal(relogin.status, 200);
    const fresh = (await relogin.json() as { token: string }).token;
    assert.equal((await fetch(`${base}/lab/view`, { headers: headers(fresh) })).status, 200);
    conn.exec("CREATE TRIGGER deny_lab_logout BEFORE INSERT ON audit_logs WHEN NEW.action='DESIGNER_LAB_LOGOUT' BEGIN SELECT RAISE(ABORT,'failure'); END");
    assert.equal((await fetch(`${base}/lab/logout`, { method: 'POST', headers: headers(fresh) })).status, 503);
    assert.equal((await fetch(`${base}/lab/view`, { headers: headers(fresh) })).status, 200, 'failed audit rolls logout back');
    conn.exec('DROP TRIGGER deny_lab_logout');
    assert.equal((await fetch(`${base}/lab/logout`, { method: 'POST', headers: headers(fresh) })).status, 204);
    assert.equal((await fetch(`${base}/lab/view`, { headers: headers(fresh) })).status, 401);
    assert.equal((await fetch(`${base}/lab/logout`, { method: 'POST', headers: headers(fresh) })).status, 401);
    const moveLogin = await login(base, designer.email, 'designer-password-123');
    const movedToken = (await moveLogin.json() as { token: string }).token;
    conn.exec('BEGIN IMMEDIATE');
    conn.prepare('UPDATE users SET property_id=? WHERE id=?').run(other.id, designer.id);
    conn.prepare('UPDATE property_memberships SET property_id=? WHERE user_id=?').run(other.id, designer.id); conn.exec('COMMIT');
    assert.equal((await fetch(`${base}/lab/view`, { headers: headers(movedToken) })).status, 401, 'old token cannot follow reassignment');
    const reassigned = await login(base, designer.email, 'designer-password-123'); assert.equal(reassigned.status, 200);
    const newToken = (await reassigned.json() as { token: string }).token;
    const newView = await fetch(`${base}/lab/view`, { headers: headers(newToken) });
    assert.equal(newView.status, 200); assert.equal(((await newView.json()) as { id: string }).id, other.id);
    conn.prepare('UPDATE designer_lab_sessions SET expires_at=0 WHERE user_id=?').run(designer.id);
    assert.equal((await fetch(`${base}/lab/view`, { headers: headers(newToken) })).status, 401, 'expired session denied');
    conn.exec('BEGIN IMMEDIATE'); conn.prepare('UPDATE users SET property_id=? WHERE id=?').run(own.id, designer.id);
    conn.prepare('UPDATE property_memberships SET property_id=? WHERE user_id=?').run(own.id, designer.id); conn.exec('COMMIT');
    const count = () => Number((conn.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as { n: number }).n);
    const before = count();
    conn.exec("CREATE TRIGGER deny_lab_login BEFORE INSERT ON audit_logs WHEN NEW.action='DESIGNER_LAB_LOGIN' BEGIN SELECT RAISE(ABORT,'failure'); END");
    const failed = await login(base, designer.email, 'designer-password-123'); assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { error: 'Login unavailable' }); assert.equal(count(), before, 'audit failure rolls session creation back');
    conn.exec('DROP TRIGGER deny_lab_login');
    const logs = db.getRecentAuditLogs(30, own.id).filter(row => row.action.startsWith('DESIGNER_LAB_'));
    assert.deepEqual(logs.map(row => row.action).sort(), ['DESIGNER_LAB_LOGIN', 'DESIGNER_LAB_LOGIN', 'DESIGNER_LAB_LOGIN', 'DESIGNER_LAB_LOGOUT']);
    assert.doesNotMatch(JSON.stringify(logs), /designer-password|lab-designer@|PRIVATE-WIFI|PRIVATE-CONTACT|dls_/);
    assert.equal(db.getPropertyById(other.id)!.name, 'Foreign hotel');
  });
  await serve(createApp().app, async base => {
    assert.equal((await fetch(`${base}/api/lab/view`)).status, 404);
    assert.equal((await fetch(`${base}/api/lab/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: credentials(designer.email, 'designer-password-123') })).status, 404);
  });
});

test('lab save verifies the exact session inside the write transaction and again after delivery', async () => {
  const own = db.addProperty({ name: 'Save hotel', type: 'hotel' });
  const other = db.addProperty({ name: 'Untouched hotel', type: 'hotel' });
  db.updateProperty(own.id, { wifiPassword: 'keep-this-secret' });
  const manager = db.createUser({ email: 'save-manager@invalid.test', name: 'Manager', password: 'manager-password-123', role: 'manager', propertyId: own.id });
  const designer = createDesignerAccount(manager.id, own.id, { email: 'save-designer@invalid.test', name: 'Designer', password: 'designer-password-123' });
  const conn = db.getDb(); const calls: string[] = [];
  let fail = false; let startDelivery: (() => void) | undefined; let resume: (() => void) | undefined;
  let bodyStarted: (() => void) | undefined;
  const app = express();
  app.use((req, _, next) => { if (req.method === 'PUT') req.once('data', () => bodyStarted?.()); next(); });
  app.use('/lab', createLabDesignerSessionRouter(async hotelId => {
    assert.equal(conn.isTransaction, false); calls.push(hotelId);
    if (startDelivery) { startDelivery(); await new Promise<void>(resolve => { resume = resolve; }); }
    if (fail) throw new Error('delivery failed');
  }));
  await serve(app, async base => {
    const authenticate = async () => { const response = await login(base, designer.email, 'designer-password-123'); assert.equal(response.status, 200); return (await response.json() as { token: string }).token; };
    const put = (token: string, payload: unknown) => fetch(`${base}/lab/view`, { method: 'PUT', headers: { ...headers(token), 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const token = await authenticate();
    const blocked = await put(token, { propertyId: other.id, patch: { name: 'attack' }, expected: { name: 'Save hotel' } });
    assert.equal(blocked.status, 400);
    assert.equal((await put(token, { patch: { wifiPassword: 'attack' }, expected: { wifiPassword: 'keep-this-secret' } })).status, 400);
    const saved = await put(token, { patch: { name: 'Edited' }, expected: { name: 'Save hotel' } });
    assert.equal(saved.status, 200); assert.equal(((await saved.json()) as { liveUpdate: string }).liveUpdate, 'requested');
    assert.deepEqual(calls, [own.id]); assert.equal(db.getPropertyById(other.id)!.name, 'Untouched hotel');
    assert.equal(db.getPropertyById(own.id)!.wifiPassword, 'keep-this-secret');
    assert.equal((await put(token, { patch: { name: 'Conflict' }, expected: { name: 'Save hotel' } })).status, 409);
    conn.exec("CREATE TRIGGER deny_lab_save BEFORE INSERT ON audit_logs WHEN NEW.action='DESIGNER_UPDATE' BEGIN SELECT RAISE(ABORT,'failure'); END");
    assert.equal((await put(token, { patch: { name: 'Audit failure' }, expected: { name: 'Edited' } })).status, 503);
    assert.equal(db.getPropertyById(own.id)!.name, 'Edited', 'audit failure rolls save back');
    conn.exec('DROP TRIGGER deny_lab_save');
    fail = true;
    const failure = await put(token, { patch: { name: 'Delivery failed' }, expected: { name: 'Edited' } });
    assert.equal(failure.status, 200); assert.equal(((await failure.json()) as { liveUpdate: string }).liveUpdate, 'failed');
    fail = false;
    const ready = new Promise<void>(resolve => { startDelivery = resolve; });
    const inflight = put(token, { patch: { name: 'Committed before logout' }, expected: { name: 'Delivery failed' } });
    await ready; assert.equal((await fetch(`${base}/lab/logout`, { method: 'POST', headers: headers(token) })).status, 204);
    resume!(); const response = await inflight;
    assert.equal(response.status, 401); assert.doesNotMatch(await response.text(), /Committed before logout/);
    assert.equal(db.getPropertyById(own.id)!.name, 'Committed before logout');
    startDelivery = undefined; resume = undefined;
    const streamingToken = await authenticate();
    const arrived = new Promise<void>(resolve => { bodyStarted = resolve; });
    const request = http.request(`${base}/lab/view`, { method: 'PUT', headers: { ...headers(streamingToken), 'Content-Type': 'application/json' } });
    const finished = new Promise<{ status: number; body: string }>((resolve, reject) => {
      request.on('error', reject); request.on('response', res => {
        let text = ''; res.setEncoding('utf8'); res.on('data', part => { text += part; });
        res.on('end', () => resolve({ status: res.statusCode!, body: text })); res.on('error', reject);
      });
    });
    request.write('{"patch":'); await arrived;
    assert.equal((await fetch(`${base}/lab/logout`, { method: 'POST', headers: headers(streamingToken) })).status, 204);
    request.end('{"name":"Too late"},"expected":{"name":"Committed before logout"}}');
    const denied = await finished; assert.equal(denied.status, 401); assert.doesNotMatch(denied.body, /Too late/);
    assert.equal(db.getPropertyById(own.id)!.name, 'Committed before logout', 'logout before transaction prevents write');
    assert.equal(calls.length, 3, 'denied and conflicting writes never publish');
  });
});
