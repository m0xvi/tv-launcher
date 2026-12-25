import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import { act, createElement } from 'react';
import sharp from 'sharp';
import { writeCachedOrnament } from '../src/lib/offlineOrnament';
import { useOfflineOrnament } from '../src/lib/useOfflineOrnament';

test('cached image is used offline, never reused for another ID, and preview mode does not access it', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true });
  const win = dom.window; const factory = new IDBFactory();
  Object.defineProperty(win, 'indexedDB', { configurable: true, value: factory });
  const raw = await sharp({ create: { width: 3, height: 3, channels: 4, background: '#112233' } }).png().toBuffer();
  const blob = new Blob([new Uint8Array(raw)], { type: 'image/png' });
  assert.equal(await writeCachedOrnament(factory, 'med-a-1234', blob), true);
  let created = 0; let revoked = 0; let requests = 0;
  win.URL.createObjectURL = () => `blob:local-${++created}`;
  win.URL.revokeObjectURL = () => { revoked++; };
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => { requests++; throw new Error('offline'); };
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  function View({ id, enabled }: { id: string; enabled: boolean }) {
    const url = useOfflineOrnament(id, enabled);
    return createElement('output', { 'data-url': url || '' });
  }
  try {
    await act(async () => { root.render(createElement(View, { id: 'med-a-1234', enabled: false })); await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(created, 0); assert.equal(requests, 0);
    await act(async () => { root.render(createElement(View, { id: 'med-a-1234', enabled: true })); await new Promise(resolve => setTimeout(resolve, 30)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(win.document.querySelector('output')!.dataset.url, 'blob:local-1');
    assert.equal(requests, 0);
    await act(async () => { root.render(createElement(View, { id: 'med-b-5678', enabled: true })); await new Promise(resolve => setTimeout(resolve, 30)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(win.document.querySelector('output')!.dataset.url, '');
    assert.equal(requests, 1); assert.equal(revoked, 1);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = oldFetch;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
