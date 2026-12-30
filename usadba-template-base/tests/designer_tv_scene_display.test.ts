import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { makeDesignPayload, previewMessage, type DesignPreviewScreen } from '../src/lib/designPreview';
import { TvDisplay } from '../src/components/tv/TvDisplay';
import type { Property } from '../server/types';

const scene = (text: string) => ({ version: 1 as const, elements: [{ id: text, kind: 'text' as const, x: 1, y: 1, width: 20, height: 10, visible: true, z: 0, text }] });

test('TV scene layers follow home, story and guide navigation without intercepting input', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://hotel.test/', pretendToBeVisual: true }); const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const payload = makeDesignPayload(previewMessage({ name: 'Hotel', fontTheme: 'heritage' } as Property, null, 'guide'))!;
  payload.designerScenes = { home: scene('home'), story: scene('story'), guide: scene('guide'), 'guide-detail': scene('detail'), apps: scene('apps') };
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  try {
    for (const [screen, expected] of [['home', 'home'], ['story', 'story'], ['guide', 'guide'], ['guide-detail', 'detail'], ['apps', 'apps']] as Array<[DesignPreviewScreen, string]>) {
      await act(async () => root.render(createElement(MemoryRouter, null, createElement(TvDisplay, { key: screen, designPreview: payload, designPreviewScreen: screen }))));
      const layers = win.document.querySelectorAll<HTMLElement>('[data-testid="designer-scene-layer"]');
      assert.equal(layers.length, 1, screen); assert.equal(layers[0].textContent, expected);
      assert.equal(layers[0].style.pointerEvents, 'none');
      if (screen === 'home') assert.ok(win.document.querySelector('[data-testid="side-nav-home"]'));
      if (screen === 'guide' || screen === 'apps' || screen === 'guide-detail') assert.ok(win.document.querySelector('[role="dialog"]'));
    }
    payload.designerScenes.home = { ...scene('broken'), elements: [{ ...scene('broken').elements[0], x: 999 }] };
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(TvDisplay, { key: 'bad', designPreview: payload, designPreviewScreen: 'home' }))));
    assert.equal(win.document.querySelector('[data-testid="designer-scene-layer"]'), null);
    assert.ok(win.document.querySelector('[data-testid="side-nav-home"]'));
  } finally {
    await act(async () => root.unmount()); win.close();
    for (const name of names) { const value = old.get(name); if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name); }
  }
});
