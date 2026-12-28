import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-legacy-matrix-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-matrix-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-matrix-bootstrap-password';
const db = await import('../server/db');
const { createApp } = await import('../server/index');
const { issueUserToken } = await import('../server/auth');

test('legacy login does not issue a token to a simulated designer; existing active roles still work', async () => {
  const hotel = db.addProperty({ name: 'Test', type: 'hotel' });
  const password = 'matrix-password-123';
  const designer = db.createUser({ email: 'designer@invalid.test', name: 'Designer', password, role: 'manager', propertyId: hotel.id });
  for (const role of ['super_admin', 'manager', 'receptionist'] as const) {
    db.createUser({ email: `${role}@invalid.test`, name: 'Control', password, role, propertyId: role === 'super_admin' ? null : hotel.id });
  }
  const conn = db.getDb(); conn.exec('PRAGMA ignore_check_constraints=ON');
  try { conn.prepare("UPDATE users SET role='designer' WHERE id=?").run(designer.id); }
  finally { conn.exec('PRAGMA ignore_check_constraints=OFF'); }
  const server = createApp().app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = (email: string, pass: string) => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pass }) });
  try {
    const rejected = await login(designer.email, password); assert.equal(rejected.status, 401);
    assert.deepEqual(await rejected.json(), { error: 'Invalid email or password' });
    assert.equal((await login(designer.email, 'wrong-password')).status, 401);
    assert.equal((await login('absent@invalid.test', password)).status, 401);
    assert.equal(db.getRecentAuditLogs(100).some(item => item.action === 'LOGIN' && item.actor === designer.email), false);
    for (const role of ['super_admin', 'manager', 'receptionist']) {
      const response = await login(`${role}@invalid.test`, password); assert.equal(response.status, 200, role);
      assert.equal((await response.json() as { user: { role: string } }).user.role, role);
    }
    conn.prepare('UPDATE users SET is_active=0 WHERE id=?').run(designer.id);
    assert.equal((await login(designer.email, password)).status, 401);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('every registered legacy admin route rejects designer bearer credentials without state changes', async () => {
  const hotel = db.addProperty({ name: 'Scoped', type: 'hotel' });
  const other = db.addProperty({ name: 'Other', type: 'hotel' });
  const room = db.addRoom(hotel.id, 'Room', '1')!;
  const otherRoom = db.addRoom(other.id, 'Foreign room', '2')!;
  const account = db.createUser({ email: 'matrix-route@invalid.test', name: 'Tester', password: 'matrix-password-123', role: 'manager', propertyId: hotel.id });
  const token = issueUserToken(account);
  const conn = db.getDb(); conn.exec('PRAGMA ignore_check_constraints=ON');
  try { conn.prepare("UPDATE users SET role='designer' WHERE id=?").run(account.id); }
  finally { conn.exec('PRAGMA ignore_check_constraints=OFF'); }
  const ctx = createApp();
  type RouteLayer = { name?: string; route?: { path: string; methods: Record<string, boolean> } };
  const stack = (ctx.app as unknown as { _router: { stack: RouteLayer[] } })._router.stack;
  assert.equal(stack.some(layer => layer.name === 'router'), false, 'nested routers require an explicit inventory');
  const registered = stack.flatMap(layer => layer.route && typeof layer.route.path === 'string' && (layer.route.path === '/api/admin' || layer.route.path.startsWith('/api/admin/') || layer.route.path === '/api/state' || layer.route.path === '/api/auth/me')
    ? Object.keys(layer.route.methods).filter(method => layer.route!.methods[method]).map(method => ({ method: method.toUpperCase(), route: layer.route!.path })) : []);
  assert.ok(registered.length >= 50, `route inventory unexpectedly short: ${registered.length}`);
  const values: Record<string, string> = { propertyId: hotel.id, roomId: room.id, userId: account.id, fontId: 'font-0123456789abcdef0123456789abcdef' };
  const materialize = (route: string, foreign = false) => route.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, (_, name: string) => encodeURIComponent(foreign && name === 'propertyId' ? other.id : foreign && name === 'roomId' ? otherRoom.id : (values[name] ?? `missing-${name}`)));
  const tables = (conn.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map(row => row.name);
  const state = () => tables.map(table => conn.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}" ORDER BY rowid`).all());
  const before = state();
  const server = ctx.app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const entry of registered) {
      for (const method of entry.method === 'GET' ? ['GET', 'HEAD'] : [entry.method]) {
        for (const foreign of entry.route.includes(':propertyId') || entry.route.includes(':roomId') ? [false, true] : [false]) {
          const url = materialize(entry.route, foreign);
          const response = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(method === 'GET' || method === 'HEAD' ? {} : { body: '{}' }) });
          assert.ok(response.status === 401 || response.status === 403, `${method} ${url} => ${response.status}`);
        }
      }
    }
    assert.deepEqual(state(), before, 'rejected legacy calls must not write to either hotel');
    db.archiveProperty(hotel.id, 'test-operator');
    const archivedSnapshot = state();
    for (const [method, url, body] of [
      ['PUT', `/api/admin/properties/${hotel.id}`, {}],
      ['POST', '/api/admin/rooms', { propertyId: hotel.id }],
      ['PUT', `/api/admin/rooms/${room.id}/stay`, {}],
    ] as const) {
      const response = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(response.status, 403, `${method} ${url} must not reveal archived status`);
    }
    assert.deepEqual(state(), archivedSnapshot);
    assert.equal((await fetch(`${base}/api/health`)).status, 200, 'public health endpoint remains available');
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
