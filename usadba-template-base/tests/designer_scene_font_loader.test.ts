import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { createSceneFontLoader } from '../src/lib/designerSceneFont';

const id = `font-${'a'.repeat(32)}`;
const bytes = Buffer.from('000100000000000000000000', 'hex');

test('scene font loading uses room credentials, validates data and drops stale device results', async () => {
  const dom = new JSDOM('', { url: 'http://hotel.test/' }); const win = dom.window;
  const names = ['window', 'localStorage'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, localStorage: { value: win.localStorage, configurable: true } });
  const originalFetch = globalThis.fetch; let calls = 0; let changeDevice = false; let badMime = false;
  globalThis.fetch = async (url, init) => {
    calls++; assert.equal(String(url), `/api/tv/room/fonts/${id}`);
    assert.equal(init?.credentials, 'omit'); assert.equal(init?.redirect, 'error');
    const headers = init?.headers as Record<string, string>;
    if (calls === 1 || calls === 2 || calls === 3) assert.equal(headers['X-Device-Token'], 'device-1');
    else assert.equal(headers['X-Preview-Token'], 'preview-secret');
    if (changeDevice) win.localStorage.setItem('smart_hotel_tv_device_token_room', 'device-2');
    return new Response(bytes, { headers: { 'content-type': badMime ? 'text/html' : 'font/ttf' } });
  };
  try {
    const load = createSceneFontLoader('room', null); const signal = new AbortController().signal;
    assert.equal(await load(id, signal), null); assert.equal(calls, 0);
    win.localStorage.setItem('smart_hotel_tv_device_token_room', 'device-1');
    assert.equal(await load('font-invalid', signal), null); assert.equal(calls, 0);
    assert.deepEqual(Buffer.from((await load(id, signal))!), bytes);
    badMime = true; assert.equal(await load(id, signal), null); badMime = false;
    changeDevice = true; assert.equal(await load(id, signal), null); changeDevice = false;
    const preview = createSceneFontLoader('room', 'preview-secret');
    assert.deepEqual(Buffer.from((await preview(id, signal))!), bytes);
    const cancelled = new AbortController(); cancelled.abort();
    assert.equal(await preview(id, cancelled.signal), null); assert.equal(calls, 4);
  } finally {
    globalThis.fetch = originalFetch; win.close();
    for (const name of names) { const value = old.get(name); if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name); }
  }
});
