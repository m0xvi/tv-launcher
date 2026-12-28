import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-legacy-access-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-legacy-test-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-test-password';
const db = await import('../server/db');
const { issueUserToken, issueDeviceToken, issuePreviewToken } = await import('../server/auth');
const { createApp } = await import('../server/index');
const { __setWeatherFetch, __resetWeatherCache } = await import('../server/weather');

test('future roles cannot use legacy TV, private media, preview tokens or old/open streams', async () => {
  __setWeatherFetch(async () => new Response('', { status: 503 }));
  const property = db.addProperty({ name: 'A', type: 'hotel' });
  const foreignProperty = db.addProperty({ name: 'B', type: 'hotel' });
  const room = db.addRoom(property.id, 'A room', '1')!;
  const manager = db.createUser({ email: 'legacy-a@invalid.test', name: 'A', password: 'test-password-123', role: 'manager', propertyId: property.id });
  const control = db.createUser({ email: 'legacy-control@invalid.test', name: 'Control', password: 'test-password-123', role: 'manager', propertyId: property.id });
  const foreign = db.createUser({ email: 'legacy-b@invalid.test', name: 'B', password: 'test-password-123', role: 'manager', propertyId: foreignProperty.id });
  const unscoped = db.createUser({ email: 'legacy-unscoped@invalid.test', name: 'Unscoped', password: 'test-password-123', role: 'manager', propertyId: null });
  const auth = { Authorization: `Bearer ${issueUserToken(manager)}` };
  const controlAuth = { Authorization: `Bearer ${issueUserToken(control)}` };
  const foreignAuth = { Authorization: `Bearer ${issueUserToken(foreign)}` };
  const unscopedAuth = { Authorization: `Bearer ${issueUserToken(unscoped)}` };
  const preview = issuePreviewToken(room.id, manager.id).token;
  const deviceToken = issueDeviceToken(room.id);
  const device = db.registerDeviceSession({ propertyId: property.id, roomId: room.id, roomName: room.name, platform: 'smart-tv', rawToken: deviceToken });
  const asset = db.createMediaAsset({ propertyId: property.id, roomId: room.id, category: 'guest_photo', filename: 'private-test.jpg', mimeType: 'image/jpeg', sizeBytes: 4, isPrivate: true });
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR!, 'private-test.jpg'), 'test');
  const ctx = createApp(); const server = ctx.app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const controllers: AbortController[] = [];
  async function ticket(url: string, headers: Record<string, string>) {
    const response = await fetch(base + url, { method: 'POST', headers });
    assert.equal(response.status, 200);
    return (await response.json() as { ticket: string }).ticket;
  }
  async function open(url: string) {
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(base + url, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader(); const decoder = new TextDecoder(); let pending = '';
    async function next() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          (async () => {
            while (!pending.includes('\n\n')) {
              const part = await reader.read();
              if (part.done) return null;
              pending += decoder.decode(part.value, { stream: true });
            }
            const end = pending.indexOf('\n\n'); const event = pending.slice(0, end); pending = pending.slice(end + 2); return event;
          })(),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('stream timeout')), 5000); }),
        ]);
      } finally { if (timer) clearTimeout(timer); }
    }
    return { next };
  }
  const streamUrl = (ticketValue: string) => `/api/tv/${room.id}/stream?ticket=${encodeURIComponent(ticketValue)}`;
  const adminStreamUrl = (ticketValue: string) => `/api/admin/stream?ticket=${encodeURIComponent(ticketValue)}`;
  const tvTicketUrl = `/api/tv/${room.id}/stream-ticket`;
  try {
    assert.equal((await fetch(`${base}/api/tv/${room.id}`, { headers: auth })).status, 200);
    assert.equal((await fetch(`${base}/api/media/${asset.id}`, { headers: auth })).status, 200);
    assert.equal((await fetch(`${base}/api/media/${asset.id}`, { headers: foreignAuth })).status, 401);
    assert.equal((await fetch(`${base}/api/media/${asset.id}`, { headers: unscopedAuth })).status, 401);
    assert.equal((await fetch(`${base}/api/tv/${room.id}`, { headers: { 'X-Preview-Token': preview } })).status, 200);
    const oldTvTicket = await ticket(tvTicketUrl, auth);
    const oldAdminTicket = await ticket('/api/admin/stream-ticket', auth);
    const tv = await open(streamUrl(await ticket(tvTicketUrl, auth)));
    const controlTv = await open(streamUrl(await ticket(tvTicketUrl, controlAuth)));
    const deviceStream = await open(streamUrl(await ticket(tvTicketUrl, { 'X-Device-Token': deviceToken })));
    assert.match((await deviceStream.next())!, /event: update/);
    const admin = await open(adminStreamUrl(await ticket('/api/admin/stream-ticket', auth)));
    const controlAdmin = await open(adminStreamUrl(await ticket('/api/admin/stream-ticket', controlAuth)));
    assert.match((await tv.next())!, /event: update/); assert.match((await controlTv.next())!, /event: update/);
    assert.match((await admin.next())!, /event: connected/); assert.match((await controlAdmin.next())!, /event: connected/);

    // Test-only simulation: the real schema does not allow designer accounts yet.
    db.getDb().exec('PRAGMA ignore_check_constraints = ON');
    try { db.getDb().prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(manager.id); }
    finally { db.getDb().exec('PRAGMA ignore_check_constraints = OFF'); }
    assert.equal((await fetch(`${base}/api/tv/${room.id}`, { headers: auth })).status, 401);
    assert.equal((await fetch(`${base}${tvTicketUrl}`, { method: 'POST', headers: auth })).status, 401);
    assert.equal((await fetch(`${base}/api/tv/${room.id}`, { headers: { 'X-Preview-Token': preview } })).status, 401);
    assert.equal((await fetch(`${base}/api/media/${asset.id}`, { headers: auth })).status, 401);
    assert.equal((await fetch(base + streamUrl(oldTvTicket))).status, 401);
    assert.equal((await fetch(base + adminStreamUrl(oldAdminTicket))).status, 401);
    db.revokeDevice(device.id);
    await ctx.broadcastRoomUpdate(room.id);
    ctx.announceDeviceStatus(device);
    assert.equal(await deviceStream.next(), null, 'revoked device stream closes before delivering the next update');
    assert.equal(await tv.next(), null, 'old TV stream closes before delivering the next update');
    assert.equal(await admin.next(), null, 'old admin stream closes before delivering the next event');
    assert.match((await controlTv.next())!, /event: update/, 'authorized TV stream still receives updates');
    assert.match((await controlAdmin.next())!, /event: device_status/, 'authorized admin stream still receives events');

    db.getDb().prepare("UPDATE users SET role = 'manager', property_id = ? WHERE id = ?").run(property.id, manager.id);
    const movedTicket = await ticket(tvTicketUrl, auth);
    db.getDb().prepare('UPDATE users SET property_id = ? WHERE id = ?').run(foreignProperty.id, manager.id);
    assert.equal((await fetch(base + streamUrl(movedTicket))).status, 401, 'a ticket cannot outlive a property change');
    const deactivatedTicket = await ticket('/api/admin/stream-ticket', auth);
    db.getDb().prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(manager.id);
    assert.equal((await fetch(base + adminStreamUrl(deactivatedTicket))).status, 401, 'a ticket cannot outlive deactivation');
  } finally {
    controllers.forEach(controller => controller.abort()); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    __setWeatherFetch(null); __resetWeatherCache(); db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
