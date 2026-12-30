import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import { act, createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { TvDisplay } from '../src/components/tv/TvDisplay';
import { getFontCacheSession, saveDeviceToken } from '../src/lib/api';
import { writeCachedSceneImage } from '../src/lib/offlineSceneImage';
import type { Property } from '../server/types';

test('paired TV uses a cached scene image offline and revokes its object URL', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window;
  const factory = new IDBFactory(); Object.defineProperty(win, 'indexedDB', { value: factory, configurable: true });
  const revoked: string[] = []; win.URL.createObjectURL = () => 'blob:offline-scene-image'; win.URL.revokeObjectURL = url => { revoked.push(url); };
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const originalFetch = globalThis.fetch; globalThis.fetch = async () => { throw new Error('offline'); };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  try {
    saveDeviceToken('room', 'device');
    const data = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    assert.equal(await writeCachedSceneImage(factory, 'room', getFontCacheSession('room')!, 'med-a-test', new Blob([data], { type: 'image/png' })), true);
    const payload = makeDesignPayload(previewMessage({ name: 'Hotel' } as Property, null))!;
    payload.designerScenes = { home: { version: 1, elements: [{ id: 'photo', kind: 'image', x: 0, y: 0, width: 25, height: 25, z: 0, visible: true, imageId: 'med-a-test' }] } };
    win.localStorage.setItem('smart_hotel_tv_cache_v2_room', JSON.stringify({ savedAt: Date.now(), payload }));
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/tv/room'] }, createElement(Routes, null, createElement(Route, { path: '/tv/:roomId', element: createElement(TvDisplay) })))));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    assert.equal(win.document.querySelector('[data-scene-element="photo"] img')?.getAttribute('src'), 'blob:offline-scene-image');
    assert.ok(win.document.querySelector('[data-testid="side-nav-home"]'));
  } finally {
    await act(async () => root.unmount()); assert.ok(revoked.includes('blob:offline-scene-image'));
    globalThis.fetch = originalFetch; win.close();
    for (const name of names) { const value = old.get(name); if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name); }
  }
});
