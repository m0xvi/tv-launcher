import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { DesignerDraftReviewPanel } from '../src/components/admin/DesignerDraftReviewPanel';
import type { DraftTemplate } from '../server/designerDraftTemplates';

const original: DraftTemplate = { id: 'draft-1', propertyId: 'hotel-1', name: 'Осенний', status: 'submitted', revision: 3, updatedAt: '2026-01-01', content: { name: 'Новое' }, baseline: { name: 'Старое' }, visual: { scenes: {}, fonts: {}, images: {} } };
test('review displays baseline and proposal, preserves conflicts, and reports failed notification', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true }); const win = dom.window;
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  win.confirm = () => true;
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  let fail = true; let reviews = 0; let withVisual = false;
  const list = async () => [{ ...original, visual: withVisual ? { scenes: {}, fonts: { body: null }, images: {} } : original.visual }];
  const review = async (property: string, id: string, revision: number, action: 'approve' | 'reject') => {
    reviews++; assert.equal(property, 'hotel-1'); assert.equal(id, 'draft-1'); assert.equal(revision, 3); assert.equal(action, 'approve');
    if (fail) throw new Error('conflict');
    return { draft: { ...original, status: 'approved' as const, revision: 4 }, liveUpdate: 'failed' as const };
  };
  const button = (name: string) => [...win.document.querySelectorAll('button')].find(b => b.textContent?.includes(name))!;
  try {
    await act(async () => root.render(createElement(DesignerDraftReviewPanel, { propertyId: 'hotel-1', list, review })));
    await act(async () => button('Осенний').click());
    assert.match(win.document.querySelector('table')!.textContent!, /Старое/); assert.match(win.document.querySelector('table')!.textContent!, /Новое/);
    await act(async () => button('Одобрить и применить').click()); assert.equal(reviews, 1); assert.match(win.document.body.textContent!, /могло измениться/);
    fail = false; await act(async () => button('Одобрить и применить').click()); assert.equal(reviews, 2); assert.match(win.document.body.textContent!, /уведомление телевизоров не подтверждено/); assert.equal(win.document.body.textContent!.includes('Одобрить и применить'), false);
    withVisual = true; await act(async () => button('Обновить список').click()); await act(async () => button('Осенний').click());
    assert.equal(button('Одобрить и применить').disabled, true); assert.match(win.document.body.textContent!, /одобрение пока недоступно/); assert.equal(button('Отклонить').disabled, false);
  } finally { await act(async () => root.unmount()); for (const [k, d] of old) { if (d) Object.defineProperty(globalThis, k, d); else Reflect.deleteProperty(globalThis, k); } win.close(); }
});
