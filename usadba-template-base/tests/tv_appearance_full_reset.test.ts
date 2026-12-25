import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { PropertySettingsModal } from '../src/components/admin/PropertySettingsModal';
import type { Property } from '../server/types';

test('full editor reset is confirmed, reversible before save, and does not change other settings', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const appearance = { version: 1 as const, elements: { heading: { fontSize: 51 }, guideCard: { width: 80 } }, ornamentStyle: 'simple' as const, fonts: { display: 'inter' as const } };
  const property = makeDesignPayload(previewMessage({ name: 'Hotel', fontTheme: 'editorial', defaultWelcomeNote: 'Hello' } as Property, appearance))!.property;
  let saves = 0; let fetches = 0; let sent: Record<string, unknown> | null = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => { if (!init?.method || init.method === 'GET') { assert.equal(input, '/api/admin/properties/design-preview/fonts'); return Response.json({ fonts: [], uploadConfigured: false }); } fetches++; assert.equal(input, '/api/admin/properties/design-preview'); sent = JSON.parse(String(init?.body)) as Record<string, unknown>; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  const button = (text: string) => [...win.document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === text)!;
  try {
    await act(async () => root.render(createElement(PropertySettingsModal, { property, onClose: () => {}, onSaved: () => { saves++; } })));
    await act(async () => button('Размеры ТВ').click());
    const frame = win.document.querySelector('iframe')!;
    const messages: Array<{ tvAppearance?: unknown; fontTheme?: string }> = [];
    frame.contentWindow!.postMessage = ((data: typeof messages[number]) => { messages.push(data); }) as typeof frame.contentWindow.postMessage;
    await act(async () => { button('Сбросить настройки редактора').click(); });
    assert.ok(win.document.querySelector('[aria-label="Подтверждение сброса редактора"]'));
    await act(async () => { button('Отменить сброс').click(); });
    assert.equal(fetches, 0);
    await act(async () => { button('Сбросить настройки редактора').click(); });
    await act(async () => { button('Подтвердить сброс редактора').click(); });
    assert.equal(messages.at(-1)?.tvAppearance, null);
    assert.equal(messages.at(-1)?.fontTheme, 'editorial');
    assert.equal(fetches, 0); assert.deepEqual(property.tvAppearance, appearance);
    await act(async () => { button('Вернуть сохранённые настройки редактора').click(); });
    await act(async () => { button('Подтвердить сброс редактора').click(); });
    assert.deepEqual(messages.at(-1)?.tvAppearance, appearance);
    assert.equal(fetches, 0);
    await act(async () => { button('Сбросить настройки редактора').click(); });
    await act(async () => { button('Подтвердить сброс редактора').click(); });
    await act(async () => { win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(fetches, 1); assert.equal(saves, 1);
    assert.equal(sent?.tvAppearance, null);
    assert.equal(Object.hasOwn(sent!, 'fontTheme'), false);
    assert.equal(Object.hasOwn(sent!, 'wifiPassword'), false);
    assert.equal(Object.hasOwn(sent!, 'defaultWelcomeNote'), false);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); globalThis.fetch = originalFetch;
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
