import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { PropertySettingsModal } from '../src/components/admin/PropertySettingsModal';
import type { Property } from '../server/types';

test('editor previews unsaved theme and font choices without saving', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const property = makeDesignPayload(previewMessage({ name: 'Hotel', fontTheme: 'heritage' } as Property, null))!.property;
  let saved = 0;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(PropertySettingsModal, { property, onClose: () => {}, onSaved: () => { saved++; } })));
    const theme = [...win.document.querySelectorAll('select')].find(el => el.querySelector('option[value="editorial"]'))!;
    await act(async () => { theme.value = 'editorial'; theme.dispatchEvent(new win.Event('change', { bubbles: true })); });
    const sizes = [...win.document.querySelectorAll('button')].find(button => button.textContent === 'Размеры ТВ')!;
    await act(async () => sizes.click());
    const previewPanel = win.document.querySelector('[data-testid="sticky-appearance-preview"]')!;
    const controls = win.document.querySelector('.tv-editor-controls')!;
    const frame = win.document.querySelector('iframe')!;
    assert.ok(previewPanel.contains(frame));
    assert.equal(previewPanel.contains(controls), false);
    assert.ok(win.document.querySelector('.max-w-7xl'), 'appearance editor gets room for the side-by-side view');
    await act(async () => { previewPanel.dispatchEvent(new win.Event('scroll')); });
    const messages: Array<{ fontTheme?: string; tvAppearance?: { fonts?: { display?: string } } }> = [];
    frame.contentWindow!.postMessage = ((data: typeof messages[number]) => { messages.push(data); }) as typeof frame.contentWindow.postMessage;
    await act(async () => win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frame.contentWindow, data: { type: 'hotel-tv-design-preview-ready' } })));
    assert.equal(messages.at(-1)?.fontTheme, 'editorial');
    const display = win.document.querySelector<HTMLSelectElement>('select[aria-label="Шрифт декоративного текста"]')!;
    await act(async () => { display.value = 'inter'; display.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(messages.at(-1)?.tvAppearance?.fonts?.display, 'inter');
    assert.equal(win.document.querySelector('iframe'), frame, 'editing keeps the same live preview mounted');
    assert.equal(messages.at(-1)?.fontTheme, 'editorial');
    assert.equal(saved, 0);
    assert.equal(property.tvAppearance, null);
    assert.equal(property.fontTheme, 'heritage');
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
