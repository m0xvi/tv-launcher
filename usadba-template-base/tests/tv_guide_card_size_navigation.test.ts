import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { GuestGuideModal } from '../src/components/tv/GuestGuideModal';
import type { Property } from '../server/types';

test('resized guide cards retain D-pad order and custom sections use the same dimensions', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const property = { name: 'Hotel', defaultWelcomeImage: '', guestGuide: [{ id: 'a', category: 'room', title: 'One', description: 'A' }, { id: 'b', category: 'services', title: 'Two', description: 'B' }], customGuide: [{ id: 'c', title: 'Example', description: 'C', children: [] }], tvAppearance: { version: 1, elements: { guideCard: { width: 80, height: 70 }, guidePanel: { width: 85, height: 80 } } } } as unknown as Property;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(GuestGuideModal, { open: true, onClose: () => {}, property, roomId: 'room', effectiveWifi: { ssid: '', password: '', security: 'nopass', hidden: false } })));
    const panel = win.document.querySelector<HTMLElement>('[data-design-element="guidePanel"]')!;
    assert.equal(panel.style.width, '85%'); assert.equal(panel.style.height, '80%');
    const first = win.document.querySelector<HTMLElement>('[data-testid="guide-card-0"]')!;
    const second = win.document.querySelector<HTMLElement>('[data-testid="guide-card-1"]')!;
    assert.equal(first.style.width, '80%'); assert.equal(first.style.height, '70%');
    assert.equal(second.style.width, '80%');
    await act(async () => { win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowDown' })); });
    assert.equal(first.dataset.focused, 'true');
    await act(async () => { win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight' })); });
    assert.equal(second.dataset.focused, 'true');
    const customTab = [...win.document.querySelectorAll('button')].find(button => button.textContent === 'Разделы')!;
    await act(async () => customTab.click());
    const custom = win.document.querySelector<HTMLElement>('[data-testid="custom-guide-0"]')!;
    assert.equal(custom.style.width, '80%'); assert.equal(custom.style.height, '70%');
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
