import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { DesignerDraftVisualPanel } from '../src/components/admin/DesignerDraftVisualPanel';
import type { DraftVisual } from '../server/designerDraftVisual';

const original = { version: 1 as const, elements: [{ id: 'old', kind: 'text' as const, x: 0, y: 0, width: 20, height: 20, visible: true, z: 1, text: 'Текущий слой' }] };
test('scene editor starts with the published layer and proposes its removal without publishing', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  let saved: DraftVisual | undefined; let dirty = false;
  const onSave = async (visual: DraftVisual, revision: number) => { saved = visual; return { visual, revision: revision + 1 }; };
  const onDirtyChange = (value: boolean) => { dirty = value; };
  const button = (name: string) => [...win.document.querySelectorAll('button')].find(b => b.textContent === name)!;
  try {
    await act(async () => root.render(createElement(DesignerDraftVisualPanel, { initial: { scenes: {}, fonts: {}, images: {} }, publishedScenes: { home: original }, revision: 1, images: [], fonts: [], onSave, onDirtyChange })));
    assert.ok(win.document.querySelector('[aria-label="Выбрать Текущий слой"]')); assert.equal(dirty, false);
    await act(async () => button('Удалить сцену после согласования').click()); assert.equal(dirty, true);
    assert.match(win.document.body.textContent!, /Сцена будет удалена после согласования/); assert.equal(saved, undefined);
    await act(async () => button('Сохранить черновик').click());
    assert.deepEqual(saved?.scenes, { home: null }); assert.equal(dirty, false);
  } finally { await act(async () => root.unmount()); win.close(); for (const [name, value] of old) { if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name); } }
});
