import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { JSDOM } from 'jsdom';
import { readCachedSceneFont, writeCachedSceneFont, SCENE_FONT_CACHE_DB, MAX_SCENE_FONT_BYTES, MAX_SCENE_FONT_TOTAL_BYTES } from '../src/lib/offlineSceneFont';
import { createSceneFontLoader } from '../src/lib/designerSceneFont';
import { getFontCacheSession, saveDeviceToken } from '../src/lib/api';

const ids = ['a', 'b', 'c', 'd'].map(c => `font-${c.repeat(32)}`);
const session = '1'.repeat(32); const bytes = new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;

test('scene font cache is bounded, isolated and atomic on invalid writes', async () => {
  const factory = new IDBFactory();
  for (const id of ids) assert.equal(await writeCachedSceneFont(factory, 'room-a', session, id, bytes), true);
  const req = factory.open(SCENE_FONT_CACHE_DB, 1);
  const db = await new Promise<IDBDatabase>((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  const rows = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
    const tx = db.transaction('fonts', 'readonly'); const request = tx.objectStore('fonts').getAll();
    request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>); request.onerror = () => reject(request.error);
  });
  assert.equal(rows.length, 3);
  for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ['data', 'id', 'roomId', 'savedAt', 'session']);
  db.close();
  const id = ids[3]; assert.deepEqual(await readCachedSceneFont(factory, 'room-a', session, id), bytes);
  assert.equal(await readCachedSceneFont(factory, 'room-b', session, id), null);
  assert.equal(await readCachedSceneFont(factory, 'room-a', '2'.repeat(32), id), null);
  assert.equal(await writeCachedSceneFont(factory, 'room-a', session, ids[0], new ArrayBuffer(MAX_SCENE_FONT_BYTES + 1)), false);
  const abort = new AbortController(); abort.abort();
  assert.equal(await writeCachedSceneFont(factory, 'room-a', session, ids[0], bytes, abort.signal), false);
  assert.ok(await readCachedSceneFont(factory, 'room-a', session, id));
  assert.equal(await writeCachedSceneFont(factory, 'room-b', '2'.repeat(32), ids[0], bytes), true);
  assert.equal(await readCachedSceneFont(factory, 'room-a', session, id), null);
  const large = (size: number) => { const b = new Uint8Array(size); b.set([0, 1, 0, 0]); return b.buffer; };
  assert.equal(await writeCachedSceneFont(factory, 'room-b', '2'.repeat(32), ids[1], large(MAX_SCENE_FONT_BYTES)), true);
  assert.equal(await writeCachedSceneFont(factory, 'room-b', '2'.repeat(32), ids[2], large(MAX_SCENE_FONT_TOTAL_BYTES - MAX_SCENE_FONT_BYTES + 1)), true);
  assert.equal(await readCachedSceneFont(factory, 'room-b', '2'.repeat(32), ids[1]), null, 'total size is bounded');
});

test('scene-only font is cached after parsing, unavailable to preview and to a re-paired device', async () => {
  const dom = new JSDOM('', { url: 'http://hotel.test/' }); const win = dom.window; const factory = new IDBFactory();
  Object.defineProperty(win, 'indexedDB', { value: factory, configurable: true });
  let rejectFont = false;
  Object.defineProperty(win, 'FontFace', { value: class { async load() { if (rejectFont) throw new Error('invalid'); return this; } }, configurable: true });
  const names = ['window', 'localStorage'] as const; const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, localStorage: { value: win.localStorage, configurable: true } });
  const originalFetch = globalThis.fetch; let requests = 0; let offline = false;
  globalThis.fetch = async () => { requests++; if (offline) throw new Error('offline'); return new Response(bytes, { headers: { 'content-type': 'font/ttf' } }); };
  try {
    saveDeviceToken('room', 'device-one');
    const load = createSceneFontLoader('room', null); const signal = new AbortController().signal;
    assert.deepEqual(await load(ids[0], signal), bytes);
    const first = getFontCacheSession('room')!;
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(await readCachedSceneFont(factory, 'room', first, ids[0]), bytes);
    offline = true; assert.deepEqual(await load(ids[0], signal), bytes); assert.equal(requests, 1);
    assert.equal(await createSceneFontLoader('room', 'preview')(ids[0], signal), null); assert.equal(requests, 2);
    saveDeviceToken('room', 'device-two'); assert.notEqual(getFontCacheSession('room'), first);
    assert.equal(await load(ids[0], signal), null); assert.equal(requests, 3);
    offline = false; rejectFont = true;
    assert.deepEqual(await load(ids[1], signal), bytes); // renderer may still try the response
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(await readCachedSceneFont(factory, 'room', getFontCacheSession('room')!, ids[1]), null, 'unparseable responses are not cached');
    assert.equal(await writeCachedSceneFont(factory, 'room', getFontCacheSession('room')!, ids[1], bytes), true);
    assert.deepEqual(await load(ids[1], signal), bytes); assert.equal(requests, 5, 'bad cached font falls back to network');
  } finally {
    globalThis.fetch = originalFetch; win.close();
    for (const name of names) { const value = old.get(name); if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name); }
  }
});
