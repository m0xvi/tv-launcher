import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import { act, createElement } from 'react';
import { saveDeviceToken, getFontCacheSession } from '../src/lib/api';
import { readCachedTvFont } from '../src/lib/offlineTvFont';
import { useCustomTvFont } from '../src/lib/useCustomTvFont';

const id = `font-${'a'.repeat(32)}`;
const font = Buffer.from('000100000000000000000000', 'hex');
const wait = () => new Promise(resolve => setTimeout(resolve, 70));

test('paired TV loads authenticated font offline only in the matching session; preview bypasses cache', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window;
  const factory = new IDBFactory(); Object.defineProperty(win, 'indexedDB', { configurable: true, value: factory });
  const faces = new Set<unknown>();
  class FakeFace { constructor(public family: string, _bytes: ArrayBuffer) {} async load() { return this; } }
  Object.defineProperty(win, 'FontFace', { configurable: true, value: FakeFace });
  Object.defineProperty(win.document, 'fonts', { configurable: true, value: { add: (face: unknown) => faces.add(face), delete: (face: unknown) => faces.delete(face) } });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const original = globalThis.fetch; let calls = 0; let offline = false;
  globalThis.fetch = async (_url, init) => {
    calls++;
    assert.ok((init?.headers as Record<string, string>)['X-Device-Token'] || (init?.headers as Record<string, string>)['X-Preview-Token']);
    if (offline) throw new Error('offline');
    return new Response(font, { headers: { 'content-type': 'font/ttf' } });
  };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  function View({ room = 'room-a', preview = null, enabled = true }: { room?: string; preview?: string | null; enabled?: boolean }) {
    const family = useCustomTvFont(room, id, preview, enabled, 'body');
    return createElement('output', { 'data-family': family ?? '' });
  }
  const family = () => win.document.querySelector('output')!.dataset.family;
  try {
    saveDeviceToken('room-a', 'device-token-one');
    await act(async () => root.render(createElement(View, {})));
    await act(async () => { await wait(); });
    assert.equal(family(), `HotelFont-${id}`); assert.equal(calls, 1);
    const firstSession = getFontCacheSession('room-a')!;
    assert.ok(await readCachedTvFont(factory, 'room-a', firstSession, id));
    await act(async () => root.render(createElement(View, { enabled: false })));
    assert.equal(faces.size, 0);
    offline = true;
    await act(async () => root.render(createElement(View, {})));
    await act(async () => { await wait(); });
    assert.equal(family(), `HotelFont-${id}`); assert.equal(calls, 1); // from cache, no network
    await act(async () => root.render(createElement(View, { preview: 'preview-token' })));
    await act(async () => { await wait(); });
    assert.equal(family(), ''); assert.equal(calls, 2); // admin preview never reads device cache
    await act(async () => root.render(createElement(View, { enabled: false })));
    saveDeviceToken('room-a', 'device-token-two');
    const secondSession = getFontCacheSession('room-a')!; assert.notEqual(secondSession, firstSession);
    await act(async () => root.render(createElement(View, {})));
    await act(async () => { await wait(); });
    assert.equal(family(), ''); assert.equal(calls, 3); // old session cannot read previous bytes
    saveDeviceToken('room-b', 'another-room-device');
    await act(async () => root.render(createElement(View, { room: 'room-b' })));
    await act(async () => { await wait(); });
    assert.equal(family(), ''); assert.equal(calls, 4);
    assert.ok(await readCachedTvFont(factory, 'room-a', firstSession, id)); // bounded old record may remain
    assert.equal(await readCachedTvFont(factory, 'room-a', secondSession, id), null);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = original;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});

test('unparseable cached font is not installed and network can replace it', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window;
  const factory = new IDBFactory(); Object.defineProperty(win, 'indexedDB', { configurable: true, value: factory });
  const faces = new Set<unknown>(); let loads = 0;
  class FakeFace { async load() { if (++loads === 1) throw new Error('corrupt cache'); return this; } }
  Object.defineProperty(win, 'FontFace', { configurable: true, value: FakeFace });
  Object.defineProperty(win.document, 'fonts', { configurable: true, value: { add: (face: unknown) => faces.add(face), delete: (face: unknown) => faces.delete(face) } });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  saveDeviceToken('room-a', 'device-token'); const session = getFontCacheSession('room-a')!;
  const oldBytes = Uint8Array.from([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]).buffer;
  const { writeCachedTvFont } = await import('../src/lib/offlineTvFont');
  assert.equal(await writeCachedTvFont(factory, 'body', 'room-a', session, id, oldBytes), true);
  const original = globalThis.fetch; let requests = 0;
  globalThis.fetch = async () => { requests++; return new Response(font, { headers: { 'content-type': 'font/ttf' } }); };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  function View() { const family = useCustomTvFont('room-a', id, null, true); return createElement('output', { 'data-family': family ?? '' }); }
  try {
    await act(async () => root.render(createElement(View)));
    await act(async () => { await wait(); });
    assert.equal(requests, 1); assert.equal(loads, 2); assert.equal(faces.size, 1);
    assert.equal(win.document.querySelector('output')!.dataset.family, `HotelFont-${id}`);
    assert.deepEqual(new Uint8Array((await readCachedTvFont(factory, 'room-a', session, id))!), new Uint8Array(font));
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = original;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});

test('a stalled IndexedDB lookup falls back to network rather than blocking the screen', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window;
  Object.defineProperty(win, 'indexedDB', { configurable: true, value: { open: () => ({}) } });
  const faces = new Set<unknown>(); class FakeFace { async load() { return this; } }
  Object.defineProperty(win, 'FontFace', { configurable: true, value: FakeFace });
  Object.defineProperty(win.document, 'fonts', { configurable: true, value: { add: (face: unknown) => faces.add(face), delete: (face: unknown) => faces.delete(face) } });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  saveDeviceToken('room-a', 'device-token');
  const original = globalThis.fetch; let requests = 0;
  globalThis.fetch = async () => { requests++; return new Response(font, { headers: { 'content-type': 'font/ttf' } }); };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  function View() { const family = useCustomTvFont('room-a', id, null, true); return createElement('output', { 'data-family': family ?? '' }); }
  try {
    await act(async () => root.render(createElement(View)));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
    assert.equal(requests, 1); assert.equal(faces.size, 1);
    assert.equal(win.document.querySelector('output')!.dataset.family, `HotelFont-${id}`);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = original;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
