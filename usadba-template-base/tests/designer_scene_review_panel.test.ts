import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { DesignerDraftReviewPanel } from '../src/components/admin/DesignerDraftReviewPanel';
import type { DraftTemplate } from '../server/designerDraftTemplates';

const oldScene = { version: 1 as const, elements: [{ id: 'old', kind: 'text' as const, x: 0, y: 0, width: 20, height: 20, z: 0, visible: true, text: 'Старый слой' }] };
const item: DraftTemplate = { id: 'draft-1', propertyId: 'hotel', name: 'Сцена', status: 'submitted', revision: 3, updatedAt: 'now', content: { name: 'Hotel' }, baseline: { name: 'Hotel' }, visual: { scenes: { home: null }, fonts: {}, images: {} }, sceneBaseline: { home: oldScene } };

test('review presents old scene and requested removal and permits approval with trusted baseline', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true }); const win = dom.window;
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  win.confirm = () => true; let calls = 0;
  const list = async () => [item];
  const review = async () => { calls++; return { draft: { ...item, status: 'approved' as const, revision: 4 }, liveUpdate: 'requested' as const }; };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const button = (text: string) => [...win.document.querySelectorAll('button')].find(node => node.textContent?.includes(text))!;
  try {
    await act(async () => root.render(createElement(DesignerDraftReviewPanel, { propertyId: 'hotel', list, review })));
    await act(async () => button('Сцена ·').click());
    assert.match(win.document.querySelector('table')!.textContent!, /Старый слой/); assert.match(win.document.querySelector('table')!.textContent!, /Удалить сцену/);
    assert.equal(button('Одобрить и применить').disabled, false);
    await act(async () => button('Одобрить и применить').click()); assert.equal(calls, 1);
  } finally { await act(async () => root.unmount()); win.close(); for (const [key, value] of old) { if (value) Object.defineProperty(globalThis, key, value); else Reflect.deleteProperty(globalThis, key); } }
});
