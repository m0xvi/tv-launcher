import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { validateTvAppearance } from '../server/tvAppearance';
import { setBuiltinTvFont, setCustomTvFont } from '../src/lib/tvAppearanceControls';

test('custom font IDs are bounded data and preserve built-in fallbacks on reset', () => {
  const id = `font-${'a'.repeat(32)}`;
  let value = setBuiltinTvFont(null, 'body', 'inter');
  value = setCustomTvFont(value, 'body', id);
  value = setCustomTvFont(value, 'display', id);
  assert.equal(validateTvAppearance(value), true);
  value = setCustomTvFont(value, 'body', null);
  assert.equal(value?.fonts?.body, 'inter'); assert.equal(value?.customFonts?.display, id);
  assert.equal(setCustomTvFont(setCustomTvFont(null, 'body', id), 'body', null), null);
  assert.throws(() => setCustomTvFont(value, 'body', 'url(evil)'));
  for (const customFonts of [{ body: 'https://example.test/a' }, { body: 'font-a' }, { body: 1 }, { other: id }, [], null]) {
    assert.equal(validateTvAppearance({ version: 1, elements: {}, customFonts }), false);
  }
});

test('only owned unused fonts can be deleted; selected and archived hotel fonts remain intact', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'font-lifecycle-'));
  process.env.DB_PATH = path.join(tmp, 'db.sqlite'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
  process.env.JWT_SECRET = 'font-lifecycle-test-secret-enough-randomness';
  process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-font-lifecycle-password';
  const db = await import('../server/db');
  const { storeSanitizedFont, getPropertyFont, listPropertyFonts, deleteUnusedPropertyFont } = await import('../server/fontStorage');
  const { DESIGNER_PUBLISHED_SCENES_SCHEMA } = await import('../server/designerPublishedScenes');
  const { issueUserToken } = await import('../server/auth');
  const { createApp } = await import('../server/index');
  const a = db.addProperty({ name: 'Life A', type: 'hotel' }); const b = db.addProperty({ name: 'Life B', type: 'hotel' });
  const manager = db.createUser({ email: 'life-a@example.test', name: 'A', password: 'password-12345', role: 'manager', propertyId: a.id });
  const desk = db.createUser({ email: 'life-desk@example.test', name: 'Desk', password: 'password-12345', role: 'receptionist', propertyId: a.id });
  const aToken = issueUserToken(manager); const deskToken = issueUserToken(desk);
  // Test fixture models trusted worker output; these bytes are not a real validated font.
  const sample = { ok: true as const, mime: 'font/ttf' as const, data: Buffer.from('000100000000000000000000', 'hex') };
  const f1 = storeSanitizedFont(a.id, sample); const f2 = storeSanitizedFont(a.id, sample); const foreign = storeSanitizedFont(b.id, sample);
  const server = createApp().app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const remove = (propertyId: string, id: string, token = aToken) => fetch(`${base}/api/admin/properties/${propertyId}/fonts/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  const save = (customFonts: unknown, token = aToken) => fetch(`${base}/api/admin/properties/${a.id}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ tvAppearance: { version: 1, elements: {}, customFonts } }) });
  try {
    assert.equal((await save({ body: foreign.id })).status, 400);
    assert.equal((await save({ body: `font-${'f'.repeat(32)}` })).status, 400);
    assert.equal((await save({ body: f1.id }, deskToken)).status, 403);
    assert.equal((await save({ body: f1.id, display: f2.id })).status, 200);
    assert.equal((await remove(a.id, f1.id, deskToken)).status, 403);
    assert.equal((await remove(b.id, foreign.id)).status, 404);
    assert.equal((await remove(a.id, foreign.id)).status, 404);
    assert.equal((await remove(a.id, f1.id)).status, 409);
    assert.equal((await remove(a.id, f2.id)).status, 409);
    assert.ok(getPropertyFont(a.id, f1.id));
    assert.equal((await save({ display: f2.id })).status, 200);
    assert.equal((await remove(a.id, f1.id)).status, 200);
    assert.equal((await remove(a.id, f1.id)).status, 404);
    assert.equal((await save({ body: f1.id })).status, 400);
    assert.equal((await save({})).status, 200);
    // A pre-existing dangling reference must not be silently written back by an unrelated update.
    db.getDb().prepare('UPDATE properties SET tv_appearance_json = ? WHERE id = ?').run(JSON.stringify({ version: 1, elements: {}, customFonts: { body: f1.id } }), a.id);
    assert.throws(() => db.updateProperty(a.id, { name: 'Unrelated change' }), /unauthorized custom font/);
    assert.throws(() => db.updateProperty(a.id, { tvAppearance: { version: 1, elements: {}, customFonts: { body: foreign.id } } }), /unauthorized custom font/);
    assert.equal((await save({})).status, 200);
    const conn = db.getDb(); conn.exec(DESIGNER_PUBLISHED_SCENES_SCHEMA);
    const otherFont = storeSanitizedFont(a.id, sample);
    const sceneFor = (id: string) => JSON.stringify({ home: { version: 1, elements: [{ id: 'text', kind: 'text', x: 0, y: 0, width: 10, height: 10, z: 0, visible: true, fontId: id }] } });
    conn.prepare('INSERT INTO designer_published_scenes VALUES (?,?)').run(a.id, sceneFor(f2.id));
    assert.equal((await remove(a.id, f2.id)).status, 409, 'scene font remains protected even when not selected globally');
    conn.prepare('UPDATE designer_published_scenes SET scenes_json=? WHERE property_id=?').run('{bad', a.id);
    assert.equal((await remove(a.id, otherFont.id)).status, 409, 'invalid scenes fail closed');
    conn.prepare('UPDATE designer_published_scenes SET scenes_json=? WHERE property_id=?').run(sceneFor(f2.id), a.id);
    const prepare = conn.prepare.bind(conn);
    conn.prepare = ((sql: string) => {
      const statement = prepare(sql);
      if (!sql.includes('DELETE FROM tv_fonts')) return statement;
      return new Proxy(statement, { get(target, key) {
        if (key === 'run') return (...args: Parameters<typeof target.run>) => {
          prepare('UPDATE designer_published_scenes SET scenes_json=? WHERE property_id=?').run(sceneFor(otherFont.id), a.id);
          return target.run(...args);
        };
        const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
      } });
    }) as typeof conn.prepare;
    try { assert.throws(() => deleteUnusedPropertyFont(a.id, otherFont.id), /Font is in use/); }
    finally { conn.prepare = prepare; }
    assert.ok(getPropertyFont(a.id, otherFont.id), 'changed snapshot must prevent deletion');
    conn.prepare('DELETE FROM designer_published_scenes WHERE property_id=?').run(a.id);
    assert.equal((await remove(a.id, otherFont.id)).status, 200);
    db.archiveProperty(a.id);
    assert.equal((await remove(a.id, f2.id)).status, 409);
    assert.equal(listPropertyFonts(a.id).length, 1);
    assert.ok(getPropertyFont(b.id, foreign.id));
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
