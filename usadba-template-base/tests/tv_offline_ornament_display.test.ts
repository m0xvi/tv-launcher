import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import { act, createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import sharp from 'sharp';
import { writeCachedOrnament } from '../src/lib/offlineOrnament';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { TvDisplay } from '../src/components/tv/TvDisplay';
import type { Property } from '../server/types';

test('paired display uses the matching public ornament from cache when network fails', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true });
  const win = dom.window; const factory = new IDBFactory();
  Object.defineProperty(win, 'indexedDB', { configurable: true, value: factory });
  win.URL.createObjectURL = () => 'blob:offline-ornament'; win.URL.revokeObjectURL = () => {};
  const raw = await sharp({ create: { width: 3, height: 3, channels: 4, background: '#112233' } }).png().toBuffer();
  assert.equal(await writeCachedOrnament(factory, 'med-a-1234', new Blob([new Uint8Array(raw)], { type: 'image/png' })), true);
  const payload = makeDesignPayload(previewMessage({ name: 'Hotel' } as Property, { version: 1, elements: {}, ornamentStyle: 'custom', ornamentImageId: 'med-a-1234' }))!;
  win.localStorage.setItem('smart_hotel_tv_cache_v2_room', JSON.stringify({ savedAt: Date.now(), payload }));
  win.localStorage.setItem('smart_hotel_tv_device_token_room', 'test-device-token');
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const oldFetch = globalThis.fetch; globalThis.fetch = async () => { throw new Error('offline'); };
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => { root.render(createElement(MemoryRouter, { initialEntries: ['/tv/room'] }, createElement(Routes, null, createElement(Route, { path: '/tv/:roomId', element: createElement(TvDisplay) })))); await new Promise(resolve => setTimeout(resolve, 30)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
    const images = win.document.querySelectorAll<HTMLImageElement>('[data-testid="home-corners"] img');
    assert.equal(images.length, 4);
    for (const image of images) assert.equal(image.getAttribute('src'), 'blob:offline-ornament');
    assert.ok(win.document.querySelector('[data-testid="side-nav-home"]'));
    assert.equal(win.localStorage.getItem('smart_hotel_tv_device_token_room'), 'test-device-token');
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = oldFetch;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
