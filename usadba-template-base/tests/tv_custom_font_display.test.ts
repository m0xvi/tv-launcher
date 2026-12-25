import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { TvDisplay } from '../src/components/tv/TvDisplay';
import type { Property } from '../server/types';

test('paired TV applies selected body/display fonts and retains built-in fallbacks', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true });
  const win = dom.window; const fontId = `font-${'a'.repeat(32)}`; const faces = new Set<unknown>();
  class FakeFace { constructor(public family: string, _bytes: ArrayBuffer) {} async load() { return this; } }
  Object.defineProperty(win, 'FontFace', { configurable: true, value: FakeFace });
  Object.defineProperty(win.document, 'fonts', { configurable: true, value: { add: (face: unknown) => faces.add(face), delete: (face: unknown) => faces.delete(face) } });
  const payload = makeDesignPayload(previewMessage({ name: 'Hotel', fontTheme: 'heritage' } as Property, {
    version: 1, elements: {}, fonts: { body: 'jakarta', display: 'georgia' }, customFonts: { body: fontId, display: fontId },
  }))!;
  win.localStorage.setItem('smart_hotel_tv_cache_v2_room', JSON.stringify({ savedAt: Date.now(), payload }));
  win.localStorage.setItem('smart_hotel_tv_device_token_room', 'test-device-token');
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const original = globalThis.fetch; let fontRequests = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url) === `/api/tv/room/fonts/${fontId}`) {
      fontRequests++; assert.equal((init?.headers as Record<string, string>)['X-Device-Token'], 'test-device-token');
      return new Response(Buffer.from('000100000000000000000000', 'hex'), { headers: { 'content-type': 'font/ttf' } });
    }
    throw new Error('offline');
  };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/tv/room'] }, createElement(Routes, null, createElement(Route, { path: '/tv/:roomId', element: createElement(TvDisplay) })))));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    const display = win.document.querySelector<HTMLElement>('.usadba-tv')!;
    assert.equal(fontRequests, 1);
    assert.match(display.style.fontFamily, /HotelFont-font-aaaa/);
    assert.match(display.style.fontFamily, /Plus Jakarta Sans/);
    assert.equal(display.dataset.fontDisplay, 'georgia');
    assert.equal(display.dataset.customDisplay, 'true');
    assert.match(display.style.getPropertyValue('--tv-custom-display-font'), /HotelFont-font-aaaa/);
    assert.match(display.style.getPropertyValue('--tv-custom-display-font'), /Georgia/);
    assert.ok(win.document.querySelector('[data-testid="side-nav-home"]'));
    assert.equal(faces.size, 1);
  } finally {
    await act(async () => root.unmount()); assert.equal(faces.size, 0); dom.window.close(); globalThis.fetch = original;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
