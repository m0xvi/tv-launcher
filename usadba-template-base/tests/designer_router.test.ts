import { assignTestDesigner } from './helpers/designerFixture';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-http-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-http-password';
process.env.JWT_SECRET = 'designer-http-test-secret-0123456789abcdef';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createDesignerRouter } = await import('../server/designerRouter');

test('unmounted designer router enforces current identity, tenant, conflicts and after-commit delivery', async () => {
  const a = db.addProperty({ name: 'A', type: 'hotel' });
  const b = db.addProperty({ name: 'B', type: 'hotel' });
  db.updateProperty(a.id, { wifiPassword: 'private-password', whatsappContact: 'private-contact' });
  const user = db.createUser({ email: 'designer-http@invalid.test', name: 'User', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const manager = db.createUser({ email: 'designer-manager@invalid.test', name: 'Manager', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const token = issueUserToken(user); const managerToken = issueUserToken(manager);
  const conn = db.getDb();
  assignTestDesigner(conn, user.id);
  const calls: string[] = []; let fail = false; let waiting: (() => void) | undefined; let started: (() => void) | undefined;
  const app = express(); app.use(express.json());
  app.use('/experiment/designer', createDesignerRouter(async id => {
    calls.push(id);
    assert.equal(conn.isTransaction, false, 'events publish only after commit');
    if (started) { started(); await new Promise<void>(resolve => { waiting = resolve; }); }
    if (fail) throw new Error('delivery unavailable');
  }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/experiment/designer/view`;
  const headers = (value: string) => ({ Authorization: `Bearer ${value}`, 'Content-Type': 'application/json' });
  const put = (body: unknown, value = token) => fetch(base, { method: 'PUT', headers: headers(value), body: JSON.stringify(body) });
  try {
    assert.equal((await fetch(base)).status, 401);
    assert.equal((await fetch(base, { headers: headers(managerToken) })).status, 401);
    const response = await fetch(base, { headers: headers(token) });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const view = await response.json() as { id: string; name: string };
    assert.equal(view.id, a.id); assert.doesNotMatch(JSON.stringify(view), /private-password|private-contact|wifiPassword/);
    assert.equal((await put({ propertyId: b.id, patch: { name: 'attack' }, expected: { name: 'A' } })).status, 400);
    assert.equal((await put({ patch: { name: 'attack', wifiPassword: 'attack' }, expected: { name: 'A' } })).status, 400);
    assert.equal(calls.length, 0);
    const saved = await put({ patch: { name: 'A edited' }, expected: { name: 'A' } });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { view: expectPartialView(db.getPropertyById(a.id)!), liveUpdate: 'requested' });
    assert.deepEqual(calls, [a.id]);
    assert.equal(db.getPropertyById(b.id)!.name, 'B');
    assert.equal(db.getPropertyById(a.id)!.wifiPassword, 'private-password');
    const conflict = await put({ patch: { name: 'stale' }, expected: { name: 'A' } });
    assert.equal(conflict.status, 409); assert.equal(calls.length, 1);
    fail = true;
    const deliveryFail = await put({ patch: { name: 'Saved despite delivery' }, expected: { name: 'A edited' } });
    assert.equal(deliveryFail.status, 200);
    assert.equal((await deliveryFail.json() as { liveUpdate: string }).liveUpdate, 'failed');
    assert.equal(db.getPropertyById(a.id)!.name, 'Saved despite delivery');
    fail = false;
    let signal!: () => void;
    const ready = new Promise<void>(resolve => { signal = resolve; }); started = signal;
    const inflight = put({ patch: { name: 'Before revoked' }, expected: { name: 'Saved despite delivery' } });
    await ready;
    conn.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(user.id);
    waiting!();
    const revoked = await inflight;
    assert.equal(revoked.status, 401);
    assert.doesNotMatch(await revoked.text(), /Before revoked/);
    assert.equal(db.getPropertyById(a.id)!.name, 'Before revoked', 'commit was not falsely rolled back');
    assert.equal((await fetch(base, { headers: headers(token) })).status, 401);
    assert.equal((await put({ patch: { name: 'no' }, expected: { name: 'Before revoked' } })).status, 401);
    conn.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(user.id);
    const membership = conn.prepare('SELECT * FROM property_memberships WHERE user_id = ?').get(user.id) as { id: string; user_id: string; property_id: string; role_id: string; created_at: string };
    const oldSubtitle = db.getPropertyById(a.id)!.subtitle;
    const membershipReady = new Promise<void>(resolve => { started = resolve; });
    const membershipInflight = put({ patch: { subtitle: 'Committed before membership revoke' }, expected: { subtitle: oldSubtitle } });
    await membershipReady;
    conn.prepare('DELETE FROM property_memberships WHERE user_id = ?').run(user.id); waiting!();
    const membershipResponse = await membershipInflight;
    assert.equal(membershipResponse.status, 401); assert.doesNotMatch(await membershipResponse.text(), /Committed before membership revoke/);
    assert.equal(db.getPropertyById(a.id)!.subtitle, 'Committed before membership revoke');
    conn.prepare('INSERT INTO property_memberships VALUES (?,?,?,?,?)').run(membership.id, membership.user_id, membership.property_id, membership.role_id, membership.created_at);
    started = undefined; waiting = undefined;
    conn.prepare('UPDATE users SET is_active = 1, property_id = ? WHERE id = ?').run(b.id, user.id);
    assert.equal((await fetch(base, { headers: headers(token) })).status, 401, 'account move alone invalidates the old membership');
    conn.prepare('UPDATE property_memberships SET property_id = ? WHERE user_id = ?').run(b.id, user.id);
    const moved = await fetch(base, { headers: headers(token) });
    assert.equal((await moved.json() as { id: string }).id, b.id);
    conn.prepare('UPDATE properties SET archived_at = ? WHERE id = ?').run('now', b.id);
    assert.equal((await fetch(base, { headers: headers(token) })).status, 401);
  } finally {
    waiting?.(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});

function expectPartialView(property: Parameters<typeof import('../server/designerView').projectDesignerView>[0]) {
  // Reuse the projection, then round-trip JSON to match HTTP's omission of undefined.
  return JSON.parse(JSON.stringify(project(property)));
}
const { projectDesignerView: project } = await import('../server/designerView');
