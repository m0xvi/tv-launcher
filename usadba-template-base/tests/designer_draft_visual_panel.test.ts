import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { DesignerDraftVisualPanel } from '../src/components/admin/DesignerDraftVisualPanel';
import type { DraftVisual } from '../server/designerDraftVisual';

const initial: DraftVisual = { scenes: { home: { version: 1, elements: [{ id: 'one', kind: 'text', x: 10, y: 10, width: 40, height: 20, visible: true, z: 1, text: 'Исходный текст' }] } }, fonts: {}, images: {} };

test('visual draft preserves edits across screens and only saves after explicit action', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true }); const win = dom.window;
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  let calls = 0; let shouldFail = true; let revision = 0;
  const save = async (value: DraftVisual, rev: number) => { calls++; revision = rev; if (shouldFail) throw new Error('conflict'); return { visual: value, revision: rev + 1 }; };
  const button = (name: string) => [...win.document.querySelectorAll('button')].find(b => b.textContent === name)!;
  try {
    await act(async () => root.render(createElement(DesignerDraftVisualPanel, { initial, revision: 4, images: [], fonts: [], onSave: save })));
    await act(async () => (win.document.querySelector('[aria-label="Выбрать Исходный текст"]') as HTMLElement).click());
    const textarea = win.document.querySelector<HTMLTextAreaElement>('[aria-label="Содержимое элемента"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Новый текст'); textarea.dispatchEvent(new win.Event('input', { bubbles: true })); });
    await act(async () => button('Гид').click()); assert.equal(win.document.querySelector('[aria-label="Выбрать Новый текст"]'), null);
    await act(async () => button('Главный').click()); assert.ok(win.document.querySelector('[aria-label="Выбрать Новый текст"]')); assert.equal(calls, 0);
    await act(async () => button('Сохранить черновик').click()); assert.equal(calls, 1); assert.equal(revision, 4);
    assert.match(win.document.querySelector('[role="status"]')!.textContent!, /ваши правки остаются/);
    assert.ok(win.document.querySelector('[aria-label="Выбрать Новый текст"]'));
    shouldFail = false; await act(async () => button('Сохранить черновик').click());
    assert.match(win.document.querySelector('[role="status"]')!.textContent!, /На телевизорах ничего не изменилось/);
    assert.equal(button('Сохранить черновик').disabled, true);
  } finally { await act(async () => root.unmount()); for (const [k, d] of old) { if (d) Object.defineProperty(globalThis, k, d); else Reflect.deleteProperty(globalThis, k); } win.close(); }
});
