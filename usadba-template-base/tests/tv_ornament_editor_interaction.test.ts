import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement, useState } from 'react';
import type { Property } from '../server/types';
import type { TvAppearance } from '../server/tvAppearance';
import { HomeSizeEditor } from '../src/components/admin/HomeSizeEditor';

test('corner controls edit the selected corner and preserve local draft across switches', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  let last: TvAppearance | null = null;
  function Harness() {
    const [value, setValue] = useState<TvAppearance | null>(null);
    return createElement(HomeSizeEditor, { property: {} as Property, value, onChange: next => { last = next; setValue(next); } });
  }
  try {
    await act(async () => root.render(createElement(Harness)));
    const corner = win.document.querySelector<HTMLSelectElement>('select[aria-label="Выберите угол"]')!;
    const checkbox = win.document.querySelector<HTMLInputElement>('fieldset input[type="checkbox"]')!;
    assert.equal(checkbox.checked, true);
    await act(async () => checkbox.click());
    assert.equal(last?.ornamentCorners?.['top-left']?.visible, false);
    await act(async () => { corner.value = 'top-right'; corner.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(checkbox.checked, true);
    await act(async () => checkbox.click());
    assert.equal(last?.ornamentCorners?.['top-right']?.visible, false);
    assert.equal(last?.ornamentCorners?.['top-left']?.visible, false);
    await act(async () => { corner.value = 'top-left'; corner.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(checkbox.checked, false);
    await act(async () => checkbox.click());
    assert.equal(last?.ornamentCorners?.['top-left'], undefined);
    assert.equal(last?.ornamentCorners?.['top-right']?.visible, false);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
