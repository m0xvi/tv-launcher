import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { DesignerPreviewView } from '../src/lib/designerSamplePreview';
import { DesignerTextEditor, type DesignerTextSave } from '../src/components/admin/DesignerTextEditor';

const view: DesignerPreviewView = {
  id: 'hotel-a', name: 'Hotel A', subtitle: 'Original', locationLabel: 'Town', logoText: 'A', accentColor: '#123456',
  fontTheme: 'heritage', tvAppearance: null, defaultWelcomeNote: 'Welcome', farewellMessage: '', checkoutChecklist: [], amenities: [],
  houseRules: [], guestGuide: [], customGuide: [], showWeather: true, showAmenities: true, showHouseRules: true,
};

test('text editor previews locally, sends only changed values with baselines, handles conflict and isolates hotel switches', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  let fetchCalls = 0;
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true },
    navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true }, fetch: { value: () => { fetchCalls++; throw new Error('unexpected network'); }, configurable: true },
  });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  const calls: Array<{ id: string; patch: unknown; expected: unknown }> = [];
  let resolveSave: ((value: { view: DesignerPreviewView; liveUpdate: 'requested' | 'failed' }) => void) | undefined;
  let rejectSave: ((error: Error) => void) | undefined;
  const onSave: DesignerTextSave = (id, patch, expected) => {
    calls.push({ id, patch, expected });
    return new Promise((resolve, reject) => { resolveSave = resolve; rejectSave = reject; });
  };
  const render = async (current: DesignerPreviewView) => act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerTextEditor, { view: current, onSave }))));
  const input = (label: string) => win.document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const set = async (node: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  const submit = async () => act(async () => { win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
  try {
    await render(view);
    assert.equal(input('Название отеля').value, 'Hotel A');
    await set(input('Название отеля'), 'Unsaved A');
    assert.match(win.document.querySelector('[aria-label="Образец экрана"]')!.textContent!, /Unsaved A/);
    assert.equal(calls.length, 0);
    await submit();
    assert.deepEqual(calls[0], { id: 'hotel-a', patch: { name: 'Unsaved A' }, expected: { name: 'Hotel A' } });
    assert.equal(win.document.querySelector('fieldset')!.disabled, true);
    await act(async () => rejectSave!(new Error('conflict')));
    assert.equal(input('Название отеля').value, 'Unsaved A');
    assert.match(win.document.querySelector('[role="status"]')!.textContent!, /правки сохранены в форме/);
    await submit();
    await act(async () => resolveSave!({ view: { ...view, name: 'Unsaved A' }, liveUpdate: 'requested' }));
    assert.match(win.document.querySelector('[role="status"]')!.textContent!, /Изменения сохранены/);
    assert.equal((win.document.querySelector('button[type="submit"]') as HTMLButtonElement).disabled, true);
    await set(input('Название отеля'), 'Pending A'); await submit();
    const pendingResolve = resolveSave!;
    const b = { ...view, id: 'hotel-b', name: 'Hotel B' };
    await render(b);
    assert.equal(input('Название отеля').value, 'Hotel B');
    await act(async () => pendingResolve({ view: { ...view, name: 'Pending A' }, liveUpdate: 'requested' }));
    assert.equal(input('Название отеля').value, 'Hotel B');
    assert.doesNotMatch(win.document.body.textContent!, /Pending A/);
    assert.equal(fetchCalls, 0);
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    win.close();
  }
});
