import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-reset-sse-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'reset-sse-test-jwt-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'reset-sse-bootstrap-password';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createApp } = await import('../server/index');

test('appearance reset reaches two room streams and preserves another hotel settings', async () => {
  const a = db.addProperty({ name: 'Hotel A', type: 'hotel' });
  const b = db.addProperty({ name: 'Hotel B', type: 'hotel' });
  const room1 = db.addRoom(a.id, 'First', '1')!;
  const room2 = db.addRoom(a.id, 'Second', '2')!;
  const old = { version: 1 as const, elements: { heading: { fontSize: 51 } } };
  const other = { version: 1 as const, elements: { heading: { fontSize: 66 } } };
  db.updateProperty(a.id, { tvAppearance: old }); db.updateProperty(b.id, { tvAppearance: other });
  const manager = db.createUser({ email: 'reset-sse@example.test', name: 'Manager', password: 'password-12345', role: 'manager', propertyId: a.id });
  const token = issueUserToken(manager);
  const server = createApp().app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => String(input).startsWith('https://api.met.no/') ? new Response('', { status: 503 }) : nativeFetch(input, init);
  const controllers: AbortController[] = [];
  async function stream(roomId: string) {
    const ticketResponse = await fetch(`${base}/api/tv/${roomId}/stream-ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    assert.equal(ticketResponse.status, 200);
    const { ticket } = await ticketResponse.json() as { ticket: string };
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(`${base}/api/tv/${roomId}/stream?ticket=${encodeURIComponent(ticket)}`, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader(); const decoder = new TextDecoder(); let pending = '';
    return async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          (async () => {
            while (true) {
              const boundary = pending.indexOf('\n\n');
              if (boundary >= 0) {
                const event = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
                const line = event.split('\n').find(part => part.startsWith('data: '));
                if (event.includes('event: update') && line) return JSON.parse(line.slice(6)) as { property: { tvAppearance: unknown } };
                continue;
              }
              const next = await reader.read();
              if (next.done) throw new Error('stream closed');
              pending += decoder.decode(next.value, { stream: true });
            }
          })(),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('SSE timeout')), 5000); }),
        ]);
      } finally { if (timer) clearTimeout(timer); }
    };
  }
  try {
    const first = await stream(room1.id); const second = await stream(room2.id);
    assert.deepEqual((await first()).property.tvAppearance, old);
    assert.deepEqual((await second()).property.tvAppearance, old);
    const response = await fetch(`${base}/api/admin/properties/${a.id}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ tvAppearance: null }) });
    assert.equal(response.status, 200);
    assert.equal((await first()).property.tvAppearance, null);
    assert.equal((await second()).property.tvAppearance, null);
    assert.deepEqual(db.getPropertyById(b.id)?.tvAppearance, other);
  } finally {
    controllers.forEach(controller => controller.abort()); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve())); globalThis.fetch = nativeFetch;
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
