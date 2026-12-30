import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-review-flow-'));
process.env.DB_PATH = path.join(dir, 'test.db'); process.env.UPLOADS_DIR = path.join(dir, 'uploads');
process.env.JWT_SECRET = 'synthetic-review-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-review-password';
const db = await import('../server/db');
const { applyDesignerRolePilot, migrateDesignerDraftSchema } = await import('../server/designerRoleMigrationPilot');
const { createDesignerFontNamesSchema } = await import('../server/designerFontNames');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { createReviewGenerationRouter } = await import('../experiments/designer-review-generation-router');
const { createDesignerDraftAdminRouter } = await import('../experiments/designer-draft-admin-router');
const { issueUserToken } = await import('../server/auth');
const { createApp } = await import('../server/index');

test('isolated review flow blocks live writes and applies submitted text only after admin approval', async () => {
  const hotel = db.addProperty({ name: 'Original', type: 'hotel' }); const other = db.addProperty({ name: 'Other', type: 'hotel' });
  const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'test-password-123', role: 'manager', propertyId: hotel.id });
  const otherManager = db.createUser({ email: 'other@invalid.test', name: 'Other', password: 'test-password-123', role: 'manager', propertyId: other.id });
  const conn = db.getDb(); const migrations = path.resolve('db/migrations');
  assert.deepEqual(applyDesignerRolePilot(conn, migrations, { enabled: true, isolatedCopyConfirmed: true, includeSessionSchema: true }), { ok: true, committed: true });
  conn.exec('BEGIN IMMEDIATE'); createDesignerFontNamesSchema(conn); conn.exec('COMMIT');
  assert.equal(migrateDesignerDraftSchema(conn, migrations), 'created');
  createDesignerAccount(manager.id, hotel.id, { email: 'designer@invalid.test', name: 'Designer', password: 'test-password-123' });
  const fontId = 'font-0123456789abcdef0123456789abcdef';
  conn.prepare('INSERT INTO tv_fonts VALUES (?,?,?,?,?)').run(fontId, hotel.id, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
  conn.prepare('INSERT INTO designer_font_names VALUES (?,?)').run(fontId, 'Свой шрифт');
  const foreignFont = 'font-11111111111111111111111111111111';
  conn.prepare('INSERT INTO tv_fonts VALUES (?,?,?,?,?)').run(foreignFont, other.id, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
  const deliveries: string[] = [];
  const app = createApp({
    designerPilotRouter: () => createReviewGenerationRouter({ readCurrent: () => 'gen_11111111111111111111111111111111' }),
    designerReviewAdminRouter: onCommitted => createDesignerDraftAdminRouter(async id => { assert.equal(conn.isTransaction, false); await onCommitted(id); deliveries.push(id); }),
  }).app;
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (url: string, method: string, token?: string, body?: unknown) => fetch(base + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const nativeFetch = globalThis.fetch; const oldEnabled = process.env.FONT_UPLOADS_ENABLED; const oldWorker = process.env.FONT_WORKER_TOKEN;
  process.env.FONT_UPLOADS_ENABLED = '1'; process.env.FONT_WORKER_TOKEN = 'a'.repeat(64);
  let sanitized = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) === 'http://font-worker:9081/sanitize') { sanitized++; return new Response(new Uint8Array(Buffer.from('000100000000000000000000', 'hex')), { headers: { 'Content-Type': 'font/ttf' } }); }
    return nativeFetch(input, init);
  }) as typeof fetch;
  try {
    assert.deepEqual(await (await call('/api/designer/mode', 'GET')).json(), { reviewOnly: true });
    const login = await call('/api/designer/login', 'POST', undefined, { email: 'designer@invalid.test', password: 'test-password-123' }); assert.equal(login.status, 200);
    const { token } = await login.json() as { token: string };
    assert.equal((await call('/api/designer/view', 'GET', token)).status, 200);
    const before = db.getPropertyById(hotel.id)!;
    for (const [method, route] of [['PUT', '/view'], ['PUT', '/selection/logo'], ['POST', '/images/logo'], ['PUT', '/fonts/selection'], ['DELETE', `/fonts/${fontId}`], ['PATCH', '/view'], ['PUT', '/VIEW/']] as const) {
      assert.equal((await call(`/api/designer${route}`, method, token, {})).status, 404, `${method} ${route} must be blocked`);
    }
    assert.equal((await call('/api/designer/fonts', 'GET')).status, 401);
    const fontList = await (await call('/api/designer/fonts', 'GET', token)).json() as { fonts: Array<{id: string; name: string}> };
    assert.equal(fontList.fonts[0].name, 'Свой шрифт');
    assert.equal((await call(`/api/designer/fonts/${fontId}`, 'GET', token)).status, 200);
    assert.equal((await call(`/api/designer/fonts/${foreignFont}`, 'GET', token)).status, 404);
    assert.equal((await call(`/api/designer/fonts/${foreignFont}/name`, 'PUT', token, { name: 'Чужой', expected: null })).status, 404);
    const upload = await fetch(`${base}/api/designer/fonts`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(12) });
    assert.equal(upload.status, 201); assert.equal(sanitized, 1);
    const uploaded = await upload.json() as { id: string };
    assert.equal((await call(`/api/designer/fonts/${uploaded.id}/name`, 'PUT', token, { name: 'Новый шрифт', expected: null })).status, 200);
    assert.deepEqual(db.getPropertyById(hotel.id), before); assert.deepEqual(deliveries, []);
    const create = await call('/api/designer/drafts', 'POST', token, { name: 'Черновик', content: { name: 'Proposed' } }); assert.equal(create.status, 201);
    const created = await create.json() as { id: string; revision: number; baseline: { name: string } }; assert.equal(created.baseline.name, 'Original');
    const submit = await call(`/api/designer/drafts/${created.id}/submit`, 'POST', token, { revision: created.revision }); assert.equal(submit.status, 200);
    const submitted = await submit.json() as { revision: number }; assert.equal(db.getPropertyById(hotel.id)!.name, 'Original'); assert.deepEqual(deliveries, []);
    const reviewPath = `/api/admin/properties/${hotel.id}/designer-drafts/${created.id}/approve`;
    assert.equal((await call(reviewPath, 'POST', issueUserToken(otherManager), { revision: submitted.revision })).status, 403);
    assert.equal((await call(reviewPath, 'POST', issueUserToken(manager), { revision: submitted.revision - 1 })).status, 409);
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Original');
    const approved = await call(reviewPath, 'POST', issueUserToken(manager), { revision: submitted.revision }); assert.equal(approved.status, 200);
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Proposed'); assert.deepEqual(deliveries, [hotel.id]);
    db.updateProperty(hotel.id, { tvAppearance: { version: 1, elements: {}, customFonts: { display: uploaded.id } } });
    const fontDraft = await (await call('/api/designer/drafts', 'POST', token, { name: 'Шрифт', content: { name: 'Font edited' } })).json() as { id: string; revision: number };
    const proposedFonts = { scenes: {}, fonts: { body: fontId }, images: {} };
    assert.equal((await call(`/api/designer/drafts/${fontDraft.id}/visual`, 'PUT', token, { revision: 1, visual: { ...proposedFonts, fontBaseline: { body: uploaded.id } } })).status, 400);
    const saveFonts = await call(`/api/designer/drafts/${fontDraft.id}/visual`, 'PUT', token, { revision: 1, visual: proposedFonts }); assert.equal(saveFonts.status, 200);
    assert.deepEqual((await saveFonts.json() as {fontBaseline: unknown}).fontBaseline, { body: null });
    db.updateProperty(hotel.id, { tvAppearance: { version: 1, elements: {}, customFonts: { body: uploaded.id, display: uploaded.id } } });
    const resave = await call(`/api/designer/drafts/${fontDraft.id}/visual`, 'PUT', token, { revision: 2, visual: proposedFonts });
    assert.deepEqual((await resave.json() as {fontBaseline: unknown}).fontBaseline, { body: null }, 'resaving must not replace the original baseline');
    assert.equal((await call(`/api/designer/drafts/${fontDraft.id}/submit`, 'POST', token, { revision: 3 })).status, 200);
    const fontReviewPath = `/api/admin/properties/${hotel.id}/designer-drafts/${fontDraft.id}/approve`;
    assert.equal((await call(fontReviewPath, 'POST', issueUserToken(manager), { revision: 4 })).status, 409);
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Proposed', 'font conflict rolls back text'); assert.deepEqual(deliveries, [hotel.id]);
    db.updateProperty(hotel.id, { tvAppearance: { version: 1, elements: {}, customFonts: { display: uploaded.id } } });
    assert.equal((await call(fontReviewPath, 'POST', issueUserToken(manager), { revision: 4 })).status, 200);
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Font edited');
    assert.deepEqual(db.getPropertyById(hotel.id)!.tvAppearance?.customFonts, { body: fontId, display: uploaded.id });
    assert.deepEqual(deliveries, [hotel.id, hotel.id]);
    const vanishedFont = 'font-22222222222222222222222222222222';
    conn.prepare('INSERT INTO tv_fonts VALUES (?,?,?,?,?)').run(vanishedFont, hotel.id, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
    const missingDraft = await (await call('/api/designer/drafts', 'POST', token, { name: 'Удалённый шрифт', content: { name: 'Must roll back' } })).json() as { id: string };
    assert.equal((await call(`/api/designer/drafts/${missingDraft.id}/visual`, 'PUT', token, { revision: 1, visual: { scenes: {}, fonts: { body: vanishedFont }, images: {} } })).status, 200);
    assert.equal((await call(`/api/designer/drafts/${missingDraft.id}/submit`, 'POST', token, { revision: 2 })).status, 200);
    conn.prepare('DELETE FROM tv_fonts WHERE id=?').run(vanishedFont);
    assert.equal((await call(`/api/admin/properties/${hotel.id}/designer-drafts/${missingDraft.id}/approve`, 'POST', issueUserToken(manager), { revision: 3 })).status, 409);
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Font edited'); assert.equal(db.getPropertyById(hotel.id)!.tvAppearance?.customFonts?.body, fontId);
    assert.deepEqual(deliveries, [hotel.id, hotel.id]);
    const visualDraft = await (await call('/api/designer/drafts', 'POST', token, { name: 'Визуальный', content: { name: 'Visual name' } })).json() as { id: string; revision: number };
    const visual = { scenes: { home: { version: 1, elements: [{ id: 'text', kind: 'text', x: 10, y: 10, width: 30, height: 20, z: 1, visible: true, text: 'Preview' }] } }, fonts: {}, images: {} };
    assert.equal((await call(`/api/designer/drafts/${visualDraft.id}/visual`, 'PUT', token, { revision: visualDraft.revision, visual })).status, 200);
    assert.equal((await call(`/api/designer/drafts/${visualDraft.id}/submit`, 'POST', token, { revision: 2 })).status, 200);
    assert.equal((await call(`/api/admin/properties/${hotel.id}/designer-drafts/${visualDraft.id}/approve`, 'POST', issueUserToken(manager), { revision: 3 })).status, 409);
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Font edited'); assert.deepEqual(deliveries, [hotel.id, hotel.id]);
    assert.equal((conn.prepare('SELECT display_name FROM designer_font_names WHERE font_id=?').get(fontId) as { display_name: string }).display_name, 'Свой шрифт');
    assert.equal((await call('/api/designer/logout', 'POST', token)).status, 204);
    assert.equal((await call('/api/designer/drafts', 'GET', token)).status, 401);
  } finally {
    globalThis.fetch = nativeFetch;
    if (oldEnabled === undefined) delete process.env.FONT_UPLOADS_ENABLED; else process.env.FONT_UPLOADS_ENABLED = oldEnabled;
    if (oldWorker === undefined) delete process.env.FONT_WORKER_TOKEN; else process.env.FONT_WORKER_TOKEN = oldWorker;
    await new Promise<void>(resolve => server.close(() => resolve())); db.resetDbConnection(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
