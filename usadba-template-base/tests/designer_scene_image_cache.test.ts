import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { fetchSceneImage, MAX_SCENE_IMAGE_BYTES, MAX_SCENE_IMAGE_TOTAL_BYTES, MAX_SCENE_IMAGES, readCachedSceneImage, SCENE_IMAGE_CACHE_DB, writeCachedSceneImage } from '../src/lib/offlineSceneImage';
import { getFontCacheSession, saveDeviceToken } from '../src/lib/api';
import { useSceneImages } from '../src/lib/useSceneImages';

const session = '1'.repeat(32);
const image = (size = 16) => { const data = new Uint8Array(size); data.set([137, 80, 78, 71, 13, 10, 26, 10]); return new Blob([data], { type: 'image/png' }); };
const assetId = (n: number) => `med-${n.toString(36)}-test`;

test('scene image storage is bounded, isolated and preserves old data on failed writes', async () => {
  const factory = new IDBFactory();
  for (let i = 0; i < MAX_SCENE_IMAGES + 1; i++) assert.equal(await writeCachedSceneImage(factory, 'room-a', session, assetId(i), image()), true);
  const req = factory.open(SCENE_IMAGE_CACHE_DB, 1);
  const db = await new Promise<IDBDatabase>((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  const rows = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => { const tx = db.transaction('images', 'readonly'); const r = tx.objectStore('images').getAll(); r.onsuccess = () => resolve(r.result as Array<Record<string, unknown>>); r.onerror = () => reject(r.error); });
  assert.equal(rows.length, MAX_SCENE_IMAGES);
  for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ['blob', 'id', 'roomId', 'savedAt', 'session']);
  db.close();
  const id = assetId(MAX_SCENE_IMAGES); assert.ok(await readCachedSceneImage(factory, 'room-a', session, id));
  assert.equal(await readCachedSceneImage(factory, 'room-b', session, id), null);
  assert.equal(await readCachedSceneImage(factory, 'room-a', '2'.repeat(32), id), null);
  assert.equal(await writeCachedSceneImage(factory, 'room-a', session, assetId(44), new Blob(['bad'], { type: 'image/png' })), false);
  const cancelled = new AbortController(); cancelled.abort();
  assert.equal(await writeCachedSceneImage(factory, 'room-a', session, assetId(44), image(), cancelled.signal), false);
  assert.ok(await readCachedSceneImage(factory, 'room-a', session, id));
  assert.equal(await writeCachedSceneImage(factory, 'room-a', session, assetId(44), image(MAX_SCENE_IMAGE_BYTES + 1)), false);
  for (let i = 50; i < 54; i++) assert.equal(await writeCachedSceneImage(factory, 'room-a', session, assetId(i), image(MAX_SCENE_IMAGE_BYTES)), true);
  assert.equal(await readCachedSceneImage(factory, 'room-a', session, assetId(50)), null);
  assert.ok(MAX_SCENE_IMAGE_TOTAL_BYTES === 3 * MAX_SCENE_IMAGE_BYTES);
});

test('scene image fetch is anonymous and rejects errors, private media, and wrong data', async () => {
  const original = globalThis.fetch; let status = 200; let type = 'image/png'; let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++; assert.equal(String(url), '/api/media/med-a-test'); assert.equal(options?.credentials, 'omit'); assert.equal(options?.redirect, 'error'); assert.equal(options?.headers, undefined);
    return new Response(await image().arrayBuffer(), { status, headers: { 'content-type': type } });
  };
  try {
    const signal = new AbortController().signal;
    assert.ok(await fetchSceneImage('med-a-test', signal));
    type = 'text/html'; assert.equal(await fetchSceneImage('med-a-test', signal), null); type = 'image/png';
    status = 401; assert.equal(await fetchSceneImage('med-a-test', signal), null);
    assert.equal(await fetchSceneImage('../private', signal), null); assert.equal(calls, 3);
  } finally { globalThis.fetch = original; }
});

test('TV preloads all scene screens for offline use and clears URLs on re-pair', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window; const factory = new IDBFactory();
  Object.defineProperty(win, 'indexedDB', { value: factory, configurable: true });
  let sequence = 0; const revoked: string[] = [];
  win.URL.createObjectURL = () => `blob:scene-${++sequence}`; win.URL.revokeObjectURL = value => { revoked.push(value); };
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const originalFetch = globalThis.fetch; let offline = false; let calls = 0;
  globalThis.fetch = async (_url, init) => { calls++; assert.equal(init?.credentials, 'omit'); if (offline) throw new Error('offline'); return new Response(await image().arrayBuffer(), { headers: { 'content-type': 'image/png' } }); };
  const s = (id: string) => ({ version: 1 as const, elements: [{ id: 'picture', kind: 'image' as const, x: 0, y: 0, width: 20, height: 20, z: 0, visible: true, imageId: id }] });
  const scenes = { home: s(assetId(1)), story: s(assetId(2)) };
  function View({ enabled }: {enabled: boolean}) { const urls = useSceneImages(scenes, 'room', enabled); return createElement('output', { 'data-home': urls[assetId(1)] ?? '', 'data-story': urls[assetId(2)] ?? '' }); }
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const wait = () => new Promise(resolve => setTimeout(resolve, 100));
  try {
    saveDeviceToken('room', 'device-one');
    await act(async () => root.render(createElement(View, { enabled: true })));
    await act(async () => { await wait(); });
    assert.equal(calls, 2); assert.match(win.document.querySelector('output')!.dataset.home!, /^blob:/); assert.match(win.document.querySelector('output')!.dataset.story!, /^blob:/);
    const firstSession = getFontCacheSession('room')!;
    assert.ok(await readCachedSceneImage(factory, 'room', firstSession, assetId(1))); assert.ok(await readCachedSceneImage(factory, 'room', firstSession, assetId(2)));
    await act(async () => root.render(createElement(View, { enabled: false })));
    assert.equal(revoked.length, 2); assert.equal(win.document.querySelector('output')!.dataset.home, '');
    offline = true;
    await act(async () => root.render(createElement(View, { enabled: true })));
    await act(async () => { await wait(); });
    assert.equal(calls, 2); assert.match(win.document.querySelector('output')!.dataset.story!, /^blob:/);
    saveDeviceToken('room', 'device-two');
    await act(async () => root.render(createElement(View, { enabled: true })));
    await act(async () => { await wait(); });
    assert.equal(calls, 4); assert.equal(win.document.querySelector('output')!.dataset.home, '');
  } finally {
    await act(async () => root.unmount()); globalThis.fetch = originalFetch; win.close();
    for (const name of names) { const value = old.get(name); if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name); }
  }
});
