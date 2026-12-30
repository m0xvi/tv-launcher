import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { DesignerSceneLayer } from '../src/components/tv/DesignerSceneLayer';

const id = 'font-0123456789abcdef0123456789abcdef';
const scene = { version: 1, elements: [{ id: 'text', kind: 'text', x: 10, y: 5, width: 40, height: 20, visible: true, z: 1, text: 'Добро пожаловать', fontId: id, fontSize: 48, imageId: 'med-a-b', background: '#123456' }, { id: 'hidden', kind: 'block', x: 0, y: 0, width: 20, height: 20, visible: false, z: 0 }] };
test('candidate TV layer renders safe data, falls back on font failure and removes faces', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true }); const win = dom.window;
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const registered = new Set<unknown>();
  Object.defineProperty(win.document, 'fonts', { value: { add: (font: unknown) => registered.add(font), delete: (font: unknown) => registered.delete(font) }, configurable: true });
  Object.defineProperty(win, 'FontFace', { value: class { constructor(public family: string) {} async load() { return this; } }, configurable: true });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  let fail = true; let calls = 0;
  const loadFont = async (fontId: string) => { calls++; assert.equal(fontId, id); return fail ? null : new ArrayBuffer(20); };
  try {
    await act(async () => root.render(createElement(DesignerSceneLayer, { input: scene, loadFont })));
    const node = win.document.querySelector<HTMLElement>('[data-scene-element="text"]')!;
    assert.equal(node.textContent, 'Добро пожаловать'); assert.equal(node.style.fontFamily, 'sans-serif');
    assert.equal(win.document.querySelector('[data-scene-element="hidden"]'), null);
    assert.equal(node.querySelector('img')!.getAttribute('src'), '/api/media/med-a-b');
    assert.equal((win.document.querySelector('[data-testid="designer-scene-layer"]') as HTMLElement).style.pointerEvents, 'none');
    assert.equal(calls, 1); assert.equal(registered.size, 0);
    fail = false;
    const loader = (fontId: string) => loadFont(fontId);
    await act(async () => root.render(createElement(DesignerSceneLayer, { input: scene, loadFont: loader })));
    assert.equal(registered.size, 1); assert.match(node.style.fontFamily, /HotelSceneFont/);
    await act(async () => root.render(createElement(DesignerSceneLayer, { input: { ...scene, elements: [{ ...scene.elements[0], imageId: 'https://invalid' }] }, loadFont: loader })));
    assert.equal(win.document.querySelector('[data-testid="designer-scene-layer"]'), null); assert.equal(registered.size, 0);
  } finally { await act(async () => root.unmount()); for (const [k, d] of old) { if (d) Object.defineProperty(globalThis, k, d); else Reflect.deleteProperty(globalThis, k); } win.close(); }
});
