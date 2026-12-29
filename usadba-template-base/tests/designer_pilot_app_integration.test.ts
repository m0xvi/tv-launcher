import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-pilot-app-'));
process.env.DB_PATH = path.join(tmp, 'synthetic.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'synthetic-pilot-integration-secret-0123456789'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-bootstrap-password';
delete process.env.TRUST_PROXY;
const db = await import('../server/db');
const { createApp } = await import('../server/index');
const { applyDesignerRolePilot } = await import('../server/designerRoleMigrationPilot');
const { issueUserToken } = await import('../server/auth');
const { createGenerationLabRouter } = await import('../experiments/designer-generation-router');
const source = { readCurrent: () => 'gen_11111111111111111111111111111111' };

test('real app accepts explicitly injected pilot router only on synthetic data; default stays off', async () => {
  const own = db.addProperty({ name: 'Synthetic own', type: 'hotel' });
  const other = db.addProperty({ name: 'Synthetic other', type: 'hotel' });
  db.updateProperty(own.id, { wifiPassword: 'PRIVATE-SYNTHETIC' });
  const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'synthetic-manager-password', role: 'manager', propertyId: own.id });
  const receptionist = db.createUser({ email: 'desk@invalid.test', name: 'Desk', password: 'synthetic-desk-password', role: 'receptionist', propertyId: own.id });
  const conn = db.getDb();
  assert.deepEqual(applyDesignerRolePilot(conn, path.resolve('db/migrations'), { enabled: true, isolatedCopyConfirmed: true, includeSessionSchema: true }), { ok: true, committed: true });
  const managerToken = issueUserToken(manager);
  const deliveries: string[] = [];
  const app = createApp({ designerPilotRouter: onCommitted => createGenerationLabRouter(source, async id => { await onCommitted(id); deliveries.push(id); }) }).app;
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const json = { 'Content-Type': 'application/json' };
  try {
    const managerHeaders = { ...json, Authorization: `Bearer ${managerToken}` };
    const account = { email: 'designer@invalid.test', name: 'Designer', password: 'synthetic-designer-password' };
    const accountUrl = (propertyId: string) => `${base}/api/admin/designer-accounts/${propertyId}`;
    assert.equal((await fetch(accountUrl(own.id), { method: 'POST', headers: json, body: JSON.stringify(account) })).status, 401);
    assert.equal((await fetch(accountUrl(own.id), { method: 'POST', headers: { ...json, Authorization: `Bearer ${issueUserToken(receptionist)}` }, body: JSON.stringify(account) })).status, 403);
    assert.equal((await fetch(accountUrl(other.id), { method: 'POST', headers: managerHeaders, body: JSON.stringify(account) })).status, 404);
    assert.equal((await fetch(accountUrl(own.id), { method: 'POST', headers: managerHeaders, body: JSON.stringify({ ...account, name: 'x'.repeat(5000) }) })).status, 413);
    assert.equal((await fetch(accountUrl(own.id), { method: 'POST', headers: managerHeaders, body: JSON.stringify({ ...account, role: 'super_admin' }) })).status, 400);
    const created = await fetch(accountUrl(own.id), { method: 'POST', headers: managerHeaders, body: JSON.stringify(account) });
    assert.equal(created.status, 201); const createdText = await created.text(); assert.doesNotMatch(createdText, /synthetic-designer-password|passwordHash/);
    const designer = JSON.parse(createdText) as { id: string };
    const missing = await fetch(`${base}/api/designer/view`); assert.equal(missing.status, 401);
    const login = await fetch(`${base}/api/designer/login`, { method: 'POST', headers: json, body: JSON.stringify({ email: 'designer@invalid.test', password: 'synthetic-designer-password' }) });
    assert.equal(login.status, 200); const token = (await login.json() as { token: string }).token;
    const headers = { ...json, Authorization: `Bearer ${token}` };
    const view = await fetch(`${base}/api/designer/view`, { headers }); assert.equal(view.status, 200);
    assert.doesNotMatch(await view.text(), /PRIVATE-SYNTHETIC|Synthetic other/);
    const save = await fetch(`${base}/api/designer/view`, { method: 'PUT', headers, body: JSON.stringify({ patch: { name: 'Updated' }, expected: { name: 'Synthetic own' } }) });
    assert.equal(save.status, 200); assert.deepEqual(deliveries, [own.id]);
    assert.equal(db.getPropertyById(own.id)!.name, 'Updated'); assert.equal(db.getPropertyById(other.id)!.name, 'Synthetic other');
    assert.equal((await fetch(`${base}/api/admin/users`, { headers })).status, 401);
    assert.equal((await fetch(accountUrl(own.id), { method: 'POST', headers, body: JSON.stringify(account) })).status, 401);
    assert.equal((await fetch(`${base}/api/designer/logout`, { method: 'POST', headers })).status, 204);
    assert.equal((await fetch(`${base}/api/designer/view`, { headers })).status, 401);
    const again = await fetch(`${base}/api/designer/login`, { method: 'POST', headers: json, body: JSON.stringify({ email: account.email, password: account.password }) });
    assert.equal(again.status, 200); const active = (await again.json() as { token: string }).token;
    assert.equal((await fetch(`${accountUrl(other.id)}/${designer.id}`, { method: 'DELETE', headers: managerHeaders })).status, 404);
    assert.equal((await fetch(`${accountUrl(own.id)}/${designer.id}`, { method: 'DELETE', headers: managerHeaders })).status, 204);
    assert.equal((await fetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${active}` } })).status, 401);
    assert.equal((await fetch(`${accountUrl(own.id)}/${designer.id}`, { method: 'DELETE', headers: managerHeaders })).status, 404);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
