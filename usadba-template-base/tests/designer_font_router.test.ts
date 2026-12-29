import { assignTestDesigner } from './helpers/designerFixture';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-font-api-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-font-password';
const db = await import('../server/db');
const { createDesignerFontNamesSchema } = await import('../server/designerFontNames');
const { getDesignerIdentity } = await import('../server/designerIdentity');
const { createDesignerSessionFontRouter } = await import('../experiments/designer-session-font-router');

test('designer font API isolates properties, uses sanitized output and reports conflicts', async () => {
  const a = db.addProperty({ name: 'A', type: 'hotel' }); const b = db.addProperty({ name: 'B', type: 'hotel' });
  const user = db.createUser({ email: 'font-api@invalid.test', name: 'Designer', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const conn = db.getDb(); assignTestDesigner(conn, user.id); createDesignerFontNamesSchema(conn);
  const foreign = 'font-11111111111111111111111111111111';
  conn.prepare('INSERT INTO tv_fonts VALUES (?, ?, ?, ?, ?)').run(foreign, b.id, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
  const events: string[] = [];
  const app = express(); app.use('/api/designer', createDesignerSessionFontRouter((_db, token) => token === 'valid' ? getDesignerIdentity(user.id) : null, async id => { events.push(id); }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/designer/fonts`;
  const nativeFetch = globalThis.fetch;
  process.env.FONT_UPLOADS_ENABLED = '1'; process.env.FONT_WORKER_TOKEN = 'a'.repeat(64);
  globalThis.fetch = (input, init) => String(input) === 'http://font-worker:9081/sanitize'
    ? Promise.resolve(new Response(Buffer.from('000100000000000000000000', 'hex'), { headers: { 'Content-Type': 'font/ttf' } })) : nativeFetch(input, init);
  const headers = { Authorization: 'Bearer valid' };
  try {
    assert.equal((await nativeFetch(url)).status, 401);
    assert.equal((await nativeFetch(`${url}/${foreign}`, { headers })).status, 404);
    const upload = await nativeFetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(20) });
    assert.equal(upload.status, 201); const font = await upload.json() as { id: string };
    assert.match(font.id, /^font-[0-9a-f]{32}$/);
    const rename = (id: string, name: string, expected: string | null) => nativeFetch(`${url}/${id}/name`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name, expected }) });
    assert.equal((await rename(foreign, 'Чужой', null)).status, 404);
    assert.equal((await rename(font.id, ' Основной ', null)).status, 200);
    assert.equal((await rename(font.id, 'Новый', null)).status, 409);
    assert.equal(((await (await nativeFetch(url, { headers })).json()) as {fonts: Array<{name: string}>}).fonts[0].name, 'Основной');
    assert.equal((await rename(font.id, 'Invalid\nName', 'Основной')).status, 400);
    assert.equal((await nativeFetch(`${url}/${font.id}`, { headers })).status, 200);
    const put = (id: string | null, expected: string | null) => nativeFetch(`${url}/selection`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ slot: 'body', id, expected }) });
    assert.equal((await put(foreign, null)).status, 400);
    assert.equal((await put(font.id, null)).status, 200);
    assert.equal((await put(null, null)).status, 409);
    assert.deepEqual(events, [a.id]);
    assert.equal(db.getPropertyById(a.id)!.tvAppearance!.customFonts!.body, font.id);
    assert.equal((await nativeFetch(`${url}/${font.id}`, { method: 'DELETE', headers })).status, 409, 'selected font cannot be deleted');
    assert.equal((await put(null, font.id)).status, 200);
    assert.equal((await nativeFetch(`${url}/${font.id}`, { method: 'DELETE', headers })).status, 200);
    assert.equal((await nativeFetch(`${url}/${font.id}`, { headers })).status, 404);
    conn.prepare('UPDATE users SET is_active=0 WHERE id=?').run(user.id);
    assert.equal((await nativeFetch(url, { headers })).status, 401);
  } finally {
    globalThis.fetch = nativeFetch; delete process.env.FONT_UPLOADS_ENABLED; delete process.env.FONT_WORKER_TOKEN;
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
