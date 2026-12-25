import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { useCustomTvFont } from '../src/lib/useCustomTvFont';

const a = `font-${'a'.repeat(32)}`; const b = `font-${'b'.repeat(32)}`;
const font = Buffer.from('000100000000000000000000', 'hex');
const wait = () => new Promise(resolve => setTimeout(resolve, 40));

test('custom font loader uses room headers, falls back, retries and rejects stale results', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true });
  const win = dom.window; const faces = new Set<unknown>(); let constructed = 0;
  class FakeFace {
    family: string;
    constructor(family: string, source: ArrayBuffer) { this.family = family; assert.ok(source instanceof ArrayBuffer); constructed++; }
    async load() { return this; }
  }
  Object.defineProperty(win, 'FontFace', { configurable: true, value: FakeFace });
  Object.defineProperty(win.document, 'fonts', { configurable: true, value: { add: (face: unknown) => faces.add(face), delete: (face: unknown) => faces.delete(face) } });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const oldFetch = globalThis.fetch; let calls = 0;
  let pending!: (response: Response) => void; let startPending!: () => void;
  const started = new Promise<void>(resolve => { startPending = resolve; });
  let delayA = false; let offline = false;
  globalThis.fetch = async (url, opts) => {
    calls++;
    assert.equal(opts?.credentials, 'omit'); assert.equal(opts?.mode, 'same-origin'); assert.equal(opts?.redirect, 'error'); assert.equal(opts?.cache, 'no-store');
    assert.equal((opts?.headers as Record<string, string>)['X-Device-Token'], 'device-secret');
    assert.ok(String(url).startsWith('/api/tv/room/fonts/font-'));
    if (offline) throw new Error('offline');
    if (delayA && String(url).endsWith(a)) { startPending(); return new Promise<Response>(resolve => { pending = resolve; }); }
    return new Response(font, { headers: { 'content-type': 'font/ttf' } });
  };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  function View({ id, enabled = true }: { id?: string; enabled?: boolean }) {
    const family = useCustomTvFont('room', id, null, enabled);
    return createElement('output', { 'data-family': family ?? '' });
  }
  const family = () => win.document.querySelector('output')!.dataset.family;
  try {
    await act(async () => root.render(createElement(View, { id: a })));
    await act(async () => { await wait(); });
    assert.equal(calls, 0); assert.equal(family(), '');
    win.localStorage.setItem('smart_hotel_tv_device_token_room', 'device-secret');
    await act(async () => root.render(createElement(View, { id: 'url(evil)' })));
    assert.equal(calls, 0);
    await act(async () => root.render(createElement(View, { id: a, enabled: false })));
    assert.equal(calls, 0);
    await act(async () => root.render(createElement(View, { id: a })));
    await act(async () => { await wait(); });
    assert.equal(family(), `HotelFont-${a}`); assert.equal(faces.size, 1); assert.equal(constructed, 1);
    offline = true;
    await act(async () => { win.dispatchEvent(new win.Event('online')); });
    await act(async () => { await wait(); });
    assert.equal(family(), ''); assert.equal(faces.size, 0);
    offline = false;
    await act(async () => { win.dispatchEvent(new win.Event('online')); });
    await act(async () => { await wait(); });
    assert.equal(family(), `HotelFont-${a}`); assert.equal(faces.size, 1);
    offline = true;
    await act(async () => root.render(createElement(View, { id: b })));
    await act(async () => { await wait(); });
    assert.equal(family(), ''); assert.equal(faces.size, 0);
    offline = false;
    await act(async () => { win.dispatchEvent(new win.Event('online')); await wait(); });
    await act(async () => { await wait(); });
    assert.equal(family(), `HotelFont-${b}`); assert.equal(faces.size, 1);
    delayA = true;
    await act(async () => root.render(createElement(View, { id: a })));
    await act(async () => { await started; });
    await act(async () => root.render(createElement(View, { id: undefined })));
    assert.equal(family(), ''); assert.equal(faces.size, 0);
    await act(async () => { pending(new Response(font, { headers: { 'content-type': 'font/ttf' } })); await wait(); });
    assert.equal(family(), ''); assert.equal(faces.size, 0);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = oldFetch;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});

test('font loader rejects invalid and oversized responses and uses preview credentials only in headers', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true });
  const win = dom.window; const faces = new Set<unknown>(); let created = 0;
  class FakeFace { constructor(_name: string, _source: ArrayBuffer) { created++; } async load() { return this; } }
  Object.defineProperty(win, 'FontFace', { configurable: true, value: FakeFace });
  Object.defineProperty(win.document, 'fonts', { configurable: true, value: { add: (face: unknown) => faces.add(face), delete: (face: unknown) => faces.delete(face) } });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const oldFetch = globalThis.fetch; let step = 0;
  globalThis.fetch = async (url, opts) => {
    assert.ok(!String(url).includes('preview-secret'));
    assert.deepEqual(opts?.headers, { 'X-Preview-Token': 'preview-secret' });
    if (step === 0) return new Response(font, { headers: { 'content-type': 'font/ttf', 'content-length': String(8 * 1024 * 1024 + 1) } });
    if (step === 1) return new Response(new Uint8Array(8 * 1024 * 1024 + 1), { headers: { 'content-type': 'font/ttf' } });
    if (step === 2) return new Response(font, { headers: { 'content-type': 'text/html' } });
    if (step === 3) return new Response(Buffer.from('not-a-font!'), { headers: { 'content-type': 'font/ttf' } });
    return new Response(font, { headers: { 'content-type': 'font/ttf' } });
  };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  function View({ id }: { id: string }) { const family = useCustomTvFont('room', id, 'preview-secret', true); return createElement('output', { 'data-family': family ?? '' }); }
  try {
    for (step = 0; step < 4; step++) {
      await act(async () => root.render(createElement(View, { id: step % 2 ? b : a })));
      await act(async () => { await wait(); });
      assert.equal(win.document.querySelector('output')!.dataset.family, ''); assert.equal(created, 0);
    }
    await act(async () => root.render(createElement(View, { id: a })));
    await act(async () => { await wait(); });
    assert.equal(win.document.querySelector('output')!.dataset.family, `HotelFont-${a}`); assert.equal(faces.size, 1);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = oldFetch;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
