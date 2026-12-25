import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { TvDisplay } from '../src/components/tv/TvDisplay';
import type { Property } from '../server/types';

test('unavailable ornament image falls back to built-in decoration', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const payload = makeDesignPayload(previewMessage({ name: 'Hotel' } as Property, { version: 1, elements: {}, ornamentStyle: 'custom', ornamentImageId: 'med-test-ab12', ornamentCorners: { 'bottom-left': { visible: false } } }))!;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload }))));
    const container = win.document.querySelector('[data-testid="home-corners"]')!;
    assert.equal(container.querySelectorAll('img').length, 3);
    await act(async () => container.querySelector('img')!.dispatchEvent(new win.Event('error')));
    assert.equal(container.querySelectorAll('img').length, 0);
    assert.equal(container.querySelectorAll('svg').length, 3);
    assert.ok(win.document.querySelector('[data-testid="side-nav-home"]'));
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
