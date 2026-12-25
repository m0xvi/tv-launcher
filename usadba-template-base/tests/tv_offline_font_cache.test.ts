import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { JSDOM } from 'jsdom';
import { FONT_CACHE_DB, MAX_CACHED_FONT_BYTES, readCachedTvFont, writeCachedTvFont } from '../src/lib/offlineTvFont';
import { saveDeviceToken, clearDeviceToken, getDeviceToken, getFontCacheSession } from '../src/lib/api';

const a = `font-${'a'.repeat(32)}`; const b = `font-${'b'.repeat(32)}`;
const session = '1'.repeat(32); const otherSession = '2'.repeat(32);
function sample(size = 16) { const bytes = new Uint8Array(size); bytes.set([0, 1, 0, 0]); return bytes.buffer; }

test('font cache is bounded to two slots, matched by room/session/ID and atomic on failure', async () => {
  const factory = new IDBFactory(); const bytes = sample();
  assert.equal(await writeCachedTvFont(factory, 'body', 'room-a', session, a, bytes), true);
  assert.deepEqual(await readCachedTvFont(factory, 'room-a', session, a), bytes);
  assert.equal(await readCachedTvFont(factory, 'room-b', session, a), null);
  assert.equal(await readCachedTvFont(factory, 'room-a', otherSession, a), null);
  assert.equal(await readCachedTvFont(factory, 'room-a', session, b), null);
  assert.equal(await writeCachedTvFont(factory, 'body', 'room-a', session, b, sample(MAX_CACHED_FONT_BYTES + 1)), false);
  assert.equal(await writeCachedTvFont(factory, 'body', 'room-a', session, b, new Uint8Array(20).buffer), false);
  assert.ok(await readCachedTvFont(factory, 'room-a', session, a));
  const aborted = new AbortController(); aborted.abort();
  assert.equal(await writeCachedTvFont(factory, 'body', 'room-a', session, b, bytes, aborted.signal), false);
  assert.equal(await writeCachedTvFont(factory, 'display', 'room-a', session, b, bytes), true);
  assert.ok(await readCachedTvFont(factory, 'room-a', session, b));
  assert.equal(await writeCachedTvFont(factory, 'body', 'room-b', otherSession, a, sample(MAX_CACHED_FONT_BYTES)), true);
  assert.equal(await readCachedTvFont(factory, 'room-a', session, a), null);
  const request = factory.open(FONT_CACHE_DB, 1);
  const connection = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const rows = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
    const tx = connection.transaction('fonts', 'readonly'); const req = tx.objectStore('fonts').getAll();
    req.onsuccess = () => resolve(req.result as Array<Record<string, unknown>>); req.onerror = () => reject(req.error);
  });
  assert.equal(rows.length, 2);
  for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ['data', 'id', 'roomId', 'session', 'slot']);
  connection.close();
});

test('cache failure is optional and invalid or corrupt records fail closed', async () => {
  const blocked = { open: () => { throw new Error('unavailable'); } } as unknown as IDBFactory;
  assert.equal(await readCachedTvFont(blocked, 'room', session, a), null);
  assert.equal(await writeCachedTvFont(blocked, 'body', 'room', session, a, sample()), false);
  const factory = new IDBFactory();
  assert.equal(await writeCachedTvFont(factory, 'body', 'room', 'bad', a, sample()), false);
  assert.equal(await writeCachedTvFont(factory, 'body', 'room', session, '../font-x', sample()), false);
  assert.equal(await writeCachedTvFont(factory, 'body', 'room', session, a, sample()), true);
  const req = factory.open(FONT_CACHE_DB, 1);
  const db = await new Promise<IDBDatabase>((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  await new Promise<void>((resolve, reject) => { const tx = db.transaction('fonts', 'readwrite'); tx.objectStore('fonts').put({ slot: 'body', roomId: 'room', session, id: a, data: new Uint8Array(30).buffer }); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  db.close(); assert.equal(await readCachedTvFont(factory, 'room', session, a), null);
});

test('font cache partition marker rotates on re-pairing and is removed on revocation', () => {
  const dom = new JSDOM('', { url: 'http://hotel.test/' });
  const names = ['window', 'localStorage'] as const; const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: dom.window, configurable: true }, localStorage: { value: dom.window.localStorage, configurable: true } });
  try {
    assert.equal(getFontCacheSession('room'), null);
    saveDeviceToken('room', 'token-one');
    const first = getFontCacheSession('room'); assert.match(first!, /^[0-9a-f]{32}$/);
    saveDeviceToken('room', 'token-one'); assert.equal(getFontCacheSession('room'), first);
    saveDeviceToken('room', 'token-two'); assert.notEqual(getFontCacheSession('room'), first);
    assert.equal(getDeviceToken('room'), 'token-two');
    clearDeviceToken('room'); assert.equal(getFontCacheSession('room'), null); assert.equal(getDeviceToken('room'), null);
    assert.equal(dom.window.localStorage.getItem('smart_hotel_tv_font_cache_session_room'), null);
  } finally {
    dom.window.close();
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
