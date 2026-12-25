import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { AppearancePreview } from '../src/components/admin/AppearancePreview';
import type { Property } from '../server/types';
import type { TvAppearance } from '../server/tvAppearance';

const a = `font-${'a'.repeat(32)}`; const b = `font-${'b'.repeat(32)}`; const c = `font-${'c'.repeat(32)}`;
const wait = () => new Promise(resolve => setTimeout(resolve, 45));

test('admin preview uses authorized font bytes without giving the frame a token or saving settings', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  win.localStorage.setItem('smart_hotel_tv_auth_token', 'admin-preview-secret');
  const oldFetch = globalThis.fetch; const calls: string[] = [];
  let releaseLate!: (response: Response) => void; let lateStarted!: () => void;
  const started = new Promise<void>(resolve => { lateStarted = resolve; });
  globalThis.fetch = async (url, init) => {
    calls.push(`${init?.method || 'GET'} ${url}`);
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer admin-preview-secret');
    assert.equal(init?.redirect, 'error'); assert.equal(init?.credentials, 'omit');
    if (String(url).endsWith(c)) { lateStarted(); return new Promise<Response>(resolve => { releaseLate = resolve; }); }
    return new Response(Buffer.from('000100000000000000000000', 'hex'), { headers: { 'content-type': 'font/ttf' } });
  };
  const property = { id: 'hotel-a', name: 'Hotel', fontTheme: 'heritage' } as Property;
  const initial: TvAppearance = { version: 1, elements: {}, fonts: { body: 'inter', display: 'georgia' }, customFonts: { body: a, display: a } };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(AppearancePreview, { property, value: null, onChange: () => {} })));
    const frame = win.document.querySelector('iframe')!; const frameWindow = frame.contentWindow!; const inside = frame.contentDocument!;
    inside.open(); inside.write('<!doctype html><html><body><div class="usadba-tv"><h1>Заголовок</h1></div></body></html>'); inside.close();
    const faces = new Set<unknown>(); let count = 0;
    class FakeFace { constructor(public family: string, public data: ArrayBuffer) { assert.ok(data instanceof ArrayBuffer); count++; } async load() { return this; } }
    Object.defineProperty(frameWindow, 'FontFace', { configurable: true, value: FakeFace });
    Object.defineProperty(inside, 'fonts', { configurable: true, value: { add: (face: unknown) => faces.add(face), delete: (face: unknown) => faces.delete(face) } });
    const messages: unknown[] = [];
    frameWindow.postMessage = ((data: unknown) => { messages.push(data); }) as typeof frameWindow.postMessage;
    await act(async () => { frame.dispatchEvent(new win.Event('load')); root.render(createElement(AppearancePreview, { property, value: initial, onChange: () => {} })); });
    await act(async () => { await wait(); });
    await act(async () => { win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frameWindow, data: { type: 'hotel-tv-design-preview-updated' } })); await wait(); });
    const element = inside.querySelector<HTMLElement>('.usadba-tv')!;
    assert.equal(count, 1); assert.equal(faces.size, 1);
    assert.match(element.style.fontFamily, /HotelFont-font-aaaa/); assert.match(element.style.fontFamily, /Inter/);
    assert.equal(element.dataset.customDisplay, 'true'); assert.match(element.style.getPropertyValue('--tv-custom-display-font'), /Georgia/);
    assert.deepEqual(calls, [`GET /api/admin/properties/hotel-a/fonts/${a}`]);
    assert.ok(messages.length); assert.ok(!JSON.stringify(messages).includes('admin-preview-secret'));
    assert.ok(!JSON.stringify(messages).includes('ArrayBuffer'));
    await act(async () => root.render(createElement(AppearancePreview, { property, value: { ...initial, customFonts: { body: b } }, onChange: () => {} })));
    await act(async () => { await wait(); });
    assert.equal(faces.size, 1); assert.match(element.style.fontFamily, /HotelFont-font-bbbb/);
    assert.equal(element.dataset.customDisplay, undefined);
    await act(async () => root.render(createElement(AppearancePreview, { property, value: { ...initial, customFonts: { body: c } }, onChange: () => {} })));
    await act(async () => { await started; });
    await act(async () => root.render(createElement(AppearancePreview, { property, value: null, onChange: () => {} })));
    await act(async () => { releaseLate(new Response(Buffer.from('000100000000000000000000', 'hex'), { headers: { 'content-type': 'font/ttf' } })); await wait(); });
    assert.equal(faces.size, 0); assert.equal(element.dataset.customDisplay, undefined); assert.equal(element.style.fontFamily, 'Inter, system-ui, sans-serif');
    assert.equal(calls.some(call => call.startsWith('PUT') || call.startsWith('POST')), false);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = oldFetch;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
