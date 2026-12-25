import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import { act, createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { saveDeviceToken, getFontCacheSession } from '../src/lib/api';
import { writeCachedTvFont } from '../src/lib/offlineTvFont';
import { TvDisplay } from '../src/components/tv/TvDisplay';
import type { Property } from '../server/types';

test('paired TV starts from matching cached font while offline without fetching font or losing pairing', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true });
  const win = dom.window; const factory = new IDBFactory(); Object.defineProperty(win, 'indexedDB', { configurable: true, value: factory });
  const faces = new Set<unknown>();
  class FakeFace { constructor(public family: string, _data: ArrayBuffer) {} async load() { return this; } }
  Object.defineProperty(win, 'FontFace', { configurable: true, value: FakeFace });
  Object.defineProperty(win.document, 'fonts', { configurable: true, value: { add: (face: unknown) => faces.add(face), delete: (face: unknown) => faces.delete(face) } });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const id = `font-${'a'.repeat(32)}`;
  const payload = makeDesignPayload(previewMessage({ name: 'Hotel', fontTheme: 'heritage' } as Property, { version: 1, elements: {}, customFonts: { body: id, display: id } }))!;
  win.localStorage.setItem('smart_hotel_tv_cache_v2_room', JSON.stringify({ savedAt: Date.now(), payload }));
  saveDeviceToken('room', 'test-device-token');
  const bytes = new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;
  assert.equal(await writeCachedTvFont(factory, 'body', 'room', getFontCacheSession('room')!, id, bytes), true);
  const original = globalThis.fetch; let fontRequests = 0;
  globalThis.fetch = async url => { if (String(url).includes('/fonts/')) fontRequests++; throw new Error('offline'); };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/tv/room'] }, createElement(Routes, null, createElement(Route, { path: '/tv/:roomId', element: createElement(TvDisplay) })))));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    const display = win.document.querySelector<HTMLElement>('.usadba-tv')!;
    assert.match(display.style.fontFamily, /HotelFont-font-aaaa/); assert.equal(display.dataset.customDisplay, 'true');
    assert.equal(fontRequests, 0); assert.equal(faces.size, 1);
    assert.ok(win.document.querySelector('[data-testid="side-nav-home"]'));
    assert.equal(win.localStorage.getItem('smart_hotel_tv_device_token_room'), 'test-device-token');
  } finally {
    await act(async () => root.unmount()); assert.equal(faces.size, 0); dom.window.close(); globalThis.fetch = original;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
