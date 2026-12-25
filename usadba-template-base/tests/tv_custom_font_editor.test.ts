import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement, useState } from 'react';
import type { Property } from '../server/types';
import type { TvAppearance } from '../server/tvAppearance';
import { FontEditor } from '../src/components/admin/FontEditor';

const f1 = `font-${'a'.repeat(32)}`; const f2 = `font-${'b'.repeat(32)}`;
const info = (id: string) => ({ id, propertyId: 'hotel-a', mime: 'font/ttf', size: 2048, createdAt: '2026-01-01T00:00:00.000Z' });
const wait = () => new Promise(resolve => setTimeout(resolve, 30));

test('admin font editor uploads immediately, edits locally and protects selected files', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  win.localStorage.setItem('smart_hotel_tv_auth_token', 'admin-test-token');
  const originalFetch = globalThis.fetch; const calls: string[] = [];
  globalThis.fetch = async (url, init) => {
    const method = init?.method || 'GET'; calls.push(`${method} ${url}`);
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer admin-test-token');
    if (method === 'GET') return Response.json({ fonts: [info(f1)], uploadConfigured: true });
    if (method === 'POST') return Response.json({ font: info(f2) }, { status: 201 });
    if (method === 'DELETE') return Response.json({ ok: true });
    throw new Error('Unexpected request');
  };
  let last: TvAppearance | null = null;
  const property = { id: 'hotel-a', tvAppearance: { version: 1, elements: {}, customFonts: { body: f1 } } } as Property;
  function Harness() {
    const [value, setValue] = useState<TvAppearance | null>(null); const [busy, setBusy] = useState(false);
    return createElement(FontEditor, { property, value, busy, onBusyChange: setBusy, onChange: next => { last = next; setValue(next); } });
  }
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(Harness)));
    await act(async () => { await wait(); });
    const fileInput = win.document.querySelector<HTMLInputElement>('input[type="file"]')!;
    assert.equal(fileInput.disabled, false);
    const file = new win.File([new Uint8Array(20)], 'test.woff2', { type: 'font/woff2' });
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    await act(async () => { fileInput.dispatchEvent(new win.Event('change', { bubbles: true })); await wait(); });
    assert.equal(calls.filter(call => call.startsWith('POST')).length, 1);
    const select = win.document.querySelector<HTMLSelectElement>('select[aria-label="Собственный шрифт основного текста"]')!;
    await act(async () => { select.value = f2; select.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(last?.customFonts?.body, f2);
    assert.equal(property.tvAppearance?.customFonts?.body, f1);
    const deleteButtons = [...win.document.querySelectorAll<HTMLButtonElement>('button')].filter(el => el.textContent === 'Удалить');
    assert.equal(deleteButtons.length, 2); assert.ok(deleteButtons.every(button => button.disabled));
    await act(async () => { select.value = ''; select.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(last, null);
    const enabledDelete = [...win.document.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent === 'Удалить' && !el.disabled)!;
    await act(async () => enabledDelete.click());
    const confirm = [...win.document.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent === 'Подтвердить удаление')!;
    await act(async () => { confirm.click(); await wait(); });
    assert.ok(calls.includes(`DELETE /api/admin/properties/hotel-a/fonts/${f2}`));
    assert.equal(calls.some(call => call.startsWith('PUT')), false);
    assert.equal(win.document.querySelectorAll('button[disabled]').length > 0, true); // saved f1 remains protected
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = originalFetch;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
