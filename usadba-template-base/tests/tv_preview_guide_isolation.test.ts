import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { TvDisplay } from '../src/components/tv/TvDisplay';
import type { Property } from '../server/types';

test('apps preview never queries or launches native apps, even when clicked or keyed', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  let calls = 0;
  (win as unknown as Window).AndroidBridge = { requestLaunchableApps: () => { calls++; }, getLaunchableApps: () => { calls++; return '[]'; }, launchApp: () => { calls++; } };
  const payload = makeDesignPayload(previewMessage({ name: 'Отель' } as Property, null, 'apps'))!;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => { root.render(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload, designPreviewScreen: 'apps' }))); });
    const tile = win.document.querySelector<HTMLButtonElement>('[data-testid="guide-app-0"]');
    assert.ok(tile);
    await act(async () => {
      tile.click();
      win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(calls, 0);
    assert.ok(win.document.querySelector('[data-testid="guide-app-0"]'));
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
