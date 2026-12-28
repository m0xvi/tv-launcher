import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-appearance-sse-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-appearance-sse-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-appearance-sse-password';
const db = await import('../server/db');
const { issueUserToken, issueDeviceToken } = await import('../server/auth');
const { createApp } = await import('../server/index');
const { createDesignerRouter } = await import('../server/designerRouter');
const { __setWeatherFetch, __resetWeatherCache } = await import('../server/weather');

test('experimental visual save sends only the correct hotel streams after commit', async () => {
  __setWeatherFetch(async () => new Response('', { status: 503 }));
  const a = db.addProperty({ name: 'A', type: 'hotel' }); const b = db.addProperty({ name: 'B', type: 'hotel' });
  const rooms = [db.addRoom(a.id, 'A1', '1')!, db.addRoom(a.id, 'A2', '2')!, db.addRoom(b.id, 'B1', '1')!];
  const user = db.createUser({ email: 'sse-design@invalid.test', name: 'Test', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const token = issueUserToken(user); const conn = db.getDb();
  conn.exec('PRAGMA ignore_check_constraints = ON');
  try { conn.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(user.id); }
  finally { conn.exec('PRAGMA ignore_check_constraints = OFF'); }
  const ctx = createApp(); const delivered: string[] = [];
  ctx.app.use('/api/designer', createDesignerRouter(async propertyId => {
    assert.equal(conn.isTransaction, false);
    delivered.push(propertyId);
    await Promise.all(db.listRooms(propertyId).map(room => ctx.broadcastRoomUpdate(room.id)));
  }));
  const server = ctx.app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const controllers: AbortController[] = [];
  async function stream(room: typeof rooms[number]) {
    const deviceToken = issueDeviceToken(room.id);
    db.registerDeviceSession({ propertyId: room.propertyId, roomId: room.id, roomName: room.name, platform: 'smart-tv', rawToken: deviceToken });
    const ticketResponse = await fetch(`${base}/api/tv/${room.id}/stream-ticket`, { method: 'POST', headers: { 'X-Device-Token': deviceToken } });
    assert.equal(ticketResponse.status, 200);
    const { ticket } = await ticketResponse.json() as { ticket: string };
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(`${base}/api/tv/${room.id}/stream?ticket=${encodeURIComponent(ticket)}`, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader(); const decoder = new TextDecoder(); let pending = '';
    return async () => {
      while (true) {
        const boundary = pending.indexOf('\n\n');
        if (boundary >= 0) {
          const event = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
          const data = event.split('\n').find(line => line.startsWith('data: '));
          if (event.includes('event: update') && data) return JSON.parse(data.slice(6)) as { property: { tvAppearance: unknown; guestGuide: Array<{ title: string }> } };
          continue;
        }
        const next = await reader.read(); if (next.done) throw new Error('stream closed');
        pending += decoder.decode(next.value, { stream: true });
      }
    };
  }
  try {
    const [one, two, foreign] = await Promise.all(rooms.map(stream));
    assert.equal((await one()).property.tvAppearance, null); assert.equal((await two()).property.tvAppearance, null); assert.equal((await foreign()).property.tvAppearance, null);
    const patch = { version: 1, elements: { heading: { fontSize: 55 } } };
    const response = await fetch(`${base}/api/designer/view`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ patch: { tvAppearance: patch }, expected: { tvAppearance: null } }) });
    assert.equal(response.status, 200); assert.equal((await response.json() as { liveUpdate: string }).liveUpdate, 'requested');
    assert.deepEqual((await one()).property.tvAppearance, patch); assert.deepEqual((await two()).property.tvAppearance, patch);
    const noForeign = await Promise.race([foreign().then(() => false), new Promise<boolean>(resolve => setTimeout(() => resolve(true), 200))]);
    assert.equal(noForeign, true, 'foreign hotel receives no update');
    assert.deepEqual(delivered, [a.id]); assert.equal(db.getPropertyById(b.id)!.tvAppearance, null);
    const conflict = await fetch(`${base}/api/designer/view`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ patch: { tvAppearance: null }, expected: { tvAppearance: null } }) });
    assert.equal(conflict.status, 409); assert.deepEqual(delivered, [a.id]);
    const originalGuide = db.getPropertyById(a.id)!.guestGuide;
    const nextGuide = originalGuide.map(item => ({ ...item, title: 'Updated guide' }));
    const guideResponse = await fetch(`${base}/api/designer/view`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ patch: { guestGuide: nextGuide }, expected: { guestGuide: originalGuide } }) });
    assert.equal(guideResponse.status, 200);
    assert.equal((await one()).property.guestGuide[0].title, 'Updated guide');
    assert.equal((await two()).property.guestGuide[0].title, 'Updated guide');
    assert.deepEqual(delivered, [a.id, a.id]);
  } finally {
    controllers.forEach(controller => controller.abort()); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    __setWeatherFetch(null); __resetWeatherCache(); db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
