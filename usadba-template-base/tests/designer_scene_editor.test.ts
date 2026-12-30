import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement, useState } from 'react';
import type { DesignerScene } from '../server/designerScene';
import { parseDesignerScene } from '../server/designerScene';
import { DesignerSceneEditor } from '../src/components/admin/DesignerSceneEditor';

test('scene editor changes only its draft and supports selection, text, background and removal', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true }); const win = dom.window;
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const initial: DesignerScene = { version: 1, elements: [{ id: 'heading', kind: 'text', x: 10, y: 10, width: 40, height: 20, visible: true, z: 1, text: 'Отель', fontSize: 48 }] };
  let latest = initial; let changes = 0;
  const App = () => { const [scene, setScene] = useState(initial); return createElement(DesignerSceneEditor, { value: scene, onChange: value => { latest = value; changes++; setScene(value); }, images: [{ id: 'med-a-b', label: 'Фон' }], fonts: [{ id: 'font-0123456789abcdef0123456789abcdef', label: 'Шрифт' }] }); };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const button = (name: string) => [...win.document.querySelectorAll('button')].find(e => e.textContent === name)!;
  try {
    await act(async () => root.render(createElement(App)));
    await act(async () => (win.document.querySelector('[aria-label="Выбрать Отель"]') as HTMLElement).click());
    const textarea = win.document.querySelector<HTMLTextAreaElement>('[aria-label="Содержимое элемента"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Новый текст'); textarea.dispatchEvent(new win.Event('input', { bubbles: true })); });
    assert.equal(latest.elements[0].text, 'Новый текст'); assert.equal(initial.elements[0].text, 'Отель');
    const select = win.document.querySelector<HTMLSelectElement>('[aria-label="Изображение элемента"]')!;
    await act(async () => { select.value = 'med-a-b'; select.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(latest.elements[0].imageId, 'med-a-b'); assert.ok(win.document.querySelector('img[src="/api/media/med-a-b"]'));
    const font = win.document.querySelector<HTMLSelectElement>('[aria-label="Шрифт элемента"]')!;
    await act(async () => { font.value = 'font-0123456789abcdef0123456789abcdef'; font.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(latest.elements[0].fontId, font.value); assert.deepEqual(parseDesignerScene(latest), latest);
    Object.defineProperty(win, 'confirm', { value: () => true, configurable: true });
    await act(async () => button('Удалить элемент').click());
    assert.equal(latest.elements.length, 0); assert.ok(changes >= 4);
  } finally { await act(async () => root.unmount()); for (const [key, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } win.close(); }
});
