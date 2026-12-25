import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createFontWorker } from '../server/fontSanitizer/worker';
import { createFontSanitizer } from '../server/fontSanitizer/sanitize';

test('real OTS integration: authenticated admin to private worker to hotel storage', { skip: !process.env.OTS_SANITIZE_PATH }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'font-real-integration-'));
  process.env.DB_PATH = path.join(tmp, 'db.sqlite'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
  process.env.JWT_SECRET = 'font-real-integration-secret-long-enough-1234567890';
  process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-font-integration-password';
  process.env.FONT_UPLOADS_ENABLED = '1'; process.env.FONT_WORKER_TOKEN = 'a'.repeat(64);
  const db = await import('../server/db');
  const { getPropertyFont } = await import('../server/fontStorage');
  const { issueUserToken } = await import('../server/auth');
  const { createApp } = await import('../server/index');
  const property = db.addProperty({ name: 'Real OTS', type: 'hotel' });
  const manager = db.createUser({ email: 'real-ots@example.test', name: 'Manager', password: 'password-12345', role: 'manager', propertyId: property.id });
  const token = issueUserToken(manager);
  const worker = createFontWorker(process.env.FONT_WORKER_TOKEN, createFontSanitizer({ executable: process.env.OTS_SANITIZE_PATH! }));
  worker.listen(0, '127.0.0.1'); await new Promise<void>(resolve => worker.once('listening', resolve));
  const workerUrl = `http://127.0.0.1:${(worker.address() as AddressInfo).port}/sanitize`;
  const server = createApp().app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/properties/${property.id}/fonts`;
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => String(input) === 'http://font-worker:9081/sanitize' ? nativeFetch(workerUrl, init) : nativeFetch(input, init);
  try {
    const source = fs.readFileSync('node_modules/@fontsource/inter/files/inter-cyrillic-400-normal.woff2');
    const response = await nativeFetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: source });
    assert.equal(response.status, 201);
    const { font } = await response.json() as { font: { id: string } };
    const stored = getPropertyFont(property.id, font.id);
    assert.equal(stored?.mime, 'font/ttf'); assert.equal(stored?.data.subarray(0, 4).toString('hex'), '00010000');
    assert.notDeepEqual(stored?.data, source);
    const broken = await nativeFetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: Buffer.from('774f46320000000000000000', 'hex') });
    assert.notEqual(broken.status, 201);
  } finally {
    globalThis.fetch = nativeFetch;
    server.closeAllConnections(); worker.closeAllConnections();
    await Promise.all([new Promise<void>(r => server.close(() => r())), new Promise<void>(r => worker.close(() => r()))]);
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
    delete process.env.FONT_UPLOADS_ENABLED; delete process.env.FONT_WORKER_TOKEN;
  }
});
