import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement, useState } from 'react';
import type { Property } from '../server/types';
import type { TvAppearance } from '../server/tvAppearance';
import { AppearancePreview } from '../src/components/admin/AppearancePreview';

test('preview drag and resize change only unsaved local appearance', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true },
    navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
  });
  Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(win.HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: () => {} });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  let last: TvAppearance | null = null;
  const property = { name: 'Demo', subtitle: '', locationLabel: '', defaultWelcomeImage: '', defaultWelcomeNote: '', logoText: '' } as Property;
  function Harness() {
    const [value, setValue] = useState<TvAppearance | null>(null);
    return createElement(AppearancePreview, { property, value, onChange: next => { last = next; setValue(next); } });
  }
  function pointer(target: Element, type: string, x: number, y: number) {
    const event = new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    target.dispatchEvent(event);
  }
  try {
    await act(async () => { root.render(createElement(Harness)); });
    const frame = win.document.querySelector('iframe')!;
    const inside = frame.contentDocument!;
    inside.open(); inside.write('<!doctype html><html><body><div data-design-element="logo"></div><h1 data-design-element="heading" style="font-size:40px">Title</h1></body></html>'); inside.close();
    const logo = inside.querySelector('[data-design-element="logo"]')!;
    logo.getBoundingClientRect = () => ({ x: 128, y: 72, left: 128, top: 72, right: 192, bottom: 130, width: 64, height: 58, toJSON: () => ({}) });
    inside.querySelector('[data-design-element="heading"]')!.getBoundingClientRect = () => ({ x: 300, y: 200, left: 300, top: 200, right: 700, bottom: 260, width: 400, height: 60, toJSON: () => ({}) });
    await act(async () => {
      win.dispatchEvent(new win.Event('resize'));
      win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frame.contentWindow, data: { type: 'hotel-tv-design-preview-updated' } }));
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    const drag = win.document.querySelector('button[aria-label="Переместить: Логотип"]');
    assert.ok(drag, 'frame produced a draggable logo outline');
    await act(async () => { pointer(drag, 'pointerdown', 100, 100); pointer(drag, 'pointermove', 164, 118); pointer(drag, 'pointerup', 164, 118); });
    assert.equal(last?.elements.logo?.offsetX, 10);
    assert.equal(last?.elements.logo?.offsetY, 5);
    const handle = win.document.querySelector('button[aria-label="Изменить размер выбранного элемента"]');
    assert.ok(handle, 'selected logo has a resize handle');
    await act(async () => { pointer(handle, 'pointerdown', 100, 100); pointer(handle, 'pointermove', 164, 136); pointer(handle, 'pointerup', 164, 136); });
    assert.equal(last?.elements.logo?.width, 12);
    assert.equal(last?.elements.logo?.height, 15);
    assert.equal(last?.elements.logo?.offsetX, 10);
    const heading = win.document.querySelector('button[aria-label="Переместить: Заголовок"]');
    assert.ok(heading);
    await act(async () => { pointer(heading, 'pointerdown', 100, 100); pointer(heading, 'pointerup', 100, 100); });
    const fontHandle = win.document.querySelector('button[aria-label="Изменить размер выбранного элемента"]');
    assert.ok(fontHandle);
    await act(async () => { pointer(fontHandle, 'pointerdown', 100, 100); pointer(fontHandle, 'pointermove', 100, 110); pointer(fontHandle, 'pointerup', 100, 110); });
    assert.equal(last?.elements.heading?.fontSize, 60);
    assert.equal(last?.elements.logo?.offsetX, 10);
    const messages: unknown[] = [];
    frame.contentWindow!.postMessage = ((data: unknown) => { messages.push(data); }) as typeof frame.contentWindow.postMessage;
    const screen = win.document.querySelector<HTMLSelectElement>('select[aria-label="Экран предпросмотра"]')!;
    await act(async () => { screen.value = 'story'; screen.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(win.document.querySelector('button[aria-label="Переместить: Логотип"]'), null);
    assert.equal(win.document.querySelector<HTMLSelectElement>('select[aria-label="Выбранный элемент"]')?.value, 'storyHeading');
    assert.equal((messages.at(-1) as { screen: string }).screen, 'story');
    assert.equal(last?.elements.logo?.offsetX, 10);
    inside.body.insertAdjacentHTML('beforeend', '<h2 data-design-element="storyHeading" style="font-size:40px">Об отеле</h2><p data-design-element="storyText">Пример</p>');
    const story = inside.querySelector('[data-design-element="storyHeading"]')!;
    story.getBoundingClientRect = () => ({ x: 300, y: 200, left: 300, top: 200, right: 700, bottom: 260, width: 400, height: 60, toJSON: () => ({}) });
    await act(async () => {
      win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frame.contentWindow, data: { type: 'hotel-tv-design-preview-updated' } }));
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    const storyDrag = win.document.querySelector('button[aria-label="Переместить: Заголовок страницы об отеле"]');
    assert.ok(storyDrag);
    await act(async () => { pointer(storyDrag, 'pointerdown', 100, 100); pointer(storyDrag, 'pointermove', 164, 118); pointer(storyDrag, 'pointerup', 164, 118); });
    assert.equal(last?.elements.storyHeading?.offsetX, 10);
    assert.equal(last?.elements.storyHeading?.offsetY, 5);
    const storyHandle = win.document.querySelector('button[aria-label="Изменить размер выбранного элемента"]');
    assert.ok(storyHandle);
    await act(async () => { pointer(storyHandle, 'pointerdown', 100, 100); pointer(storyHandle, 'pointermove', 100, 110); pointer(storyHandle, 'pointerup', 100, 110); });
    assert.equal(last?.elements.storyHeading?.fontSize, 60);
    assert.equal(last?.elements.logo?.offsetX, 10);
    await act(async () => { screen.value = 'guide'; screen.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal((messages.at(-1) as { screen: string }).screen, 'guide');
    inside.body.insertAdjacentHTML('beforeend', '<h3 data-design-element="guideCardTitle" style="font-size:20px">Карточка</h3>');
    inside.querySelector('[data-design-element="guideCardTitle"]')!.getBoundingClientRect = () => ({ x: 300, y: 200, left: 300, top: 200, right: 700, bottom: 260, width: 400, height: 60, toJSON: () => ({}) });
    await act(async () => {
      win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frame.contentWindow, data: { type: 'hotel-tv-design-preview-updated' } }));
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    const card = win.document.querySelector('button[aria-label="Переместить: Заголовки карточек"]');
    assert.ok(card);
    await act(async () => { pointer(card, 'pointerdown', 100, 100); pointer(card, 'pointermove', 164, 118); pointer(card, 'pointerup', 164, 118); });
    assert.equal(last?.elements.guideCardTitle?.offsetX, 10);
    assert.equal(last?.elements.guideCardTitle?.offsetY, 5);
    const cardHandle = win.document.querySelector('button[aria-label="Изменить размер выбранного элемента"]');
    assert.ok(cardHandle);
    await act(async () => { pointer(cardHandle, 'pointerdown', 100, 100); pointer(cardHandle, 'pointermove', 100, 105); pointer(cardHandle, 'pointerup', 100, 105); });
    assert.equal(last?.elements.guideCardTitle?.fontSize, 30);
    assert.equal(last?.elements.storyHeading?.offsetX, 10);
    inside.body.insertAdjacentHTML('beforeend', '<div data-design-element="guideCard"></div>');
    inside.querySelector('[data-design-element="guideCard"]')!.getBoundingClientRect = () => ({ x: 300, y: 200, left: 300, top: 200, right: 700, bottom: 400, width: 400, height: 200, toJSON: () => ({}) });
    await act(async () => {
      win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frame.contentWindow, data: { type: 'hotel-tv-design-preview-updated' } }));
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    const tile = win.document.querySelector('button[aria-label="Выбрать: Карточки гида"]');
    assert.ok(tile);
    await act(async () => { pointer(tile, 'pointerdown', 100, 100); pointer(tile, 'pointerup', 100, 100); });
    assert.equal(win.document.querySelector<HTMLInputElement>('input[aria-label="Сдвиг по горизонтали"]'), null);
    const tileHandle = win.document.querySelector('button[aria-label="Изменить размер выбранного элемента"]');
    assert.ok(tileHandle);
    await act(async () => { pointer(tileHandle, 'pointerdown', 100, 100); pointer(tileHandle, 'pointermove', 80, 90); pointer(tileHandle, 'pointerup', 80, 90); });
    assert.equal(last?.elements.guideCard?.width, 90);
    assert.equal(last?.elements.guideCard?.height, 90);
    assert.equal(last?.elements.guideCardTitle?.offsetX, 10);
    inside.body.insertAdjacentHTML('beforeend', '<div data-design-element="guidePanel"></div>');
    inside.querySelector('[data-design-element="guidePanel"]')!.getBoundingClientRect = () => ({ x: 140, y: 60, left: 140, top: 60, right: 1140, bottom: 660, width: 1000, height: 600, toJSON: () => ({}) });
    await act(async () => {
      win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frame.contentWindow, data: { type: 'hotel-tv-design-preview-updated' } }));
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    const panel = win.document.querySelector('button[aria-label="Выбрать: Окно гида"]');
    assert.ok(panel);
    await act(async () => { pointer(panel, 'pointerdown', 100, 100); pointer(panel, 'pointerup', 100, 100); });
    assert.equal(win.document.querySelector<HTMLInputElement>('input[aria-label="Сдвиг по горизонтали"]'), null);
    const panelHandle = win.document.querySelector('button[aria-label="Изменить размер выбранного элемента"]');
    assert.ok(panelHandle);
    await act(async () => { pointer(panelHandle, 'pointerdown', 100, 100); pointer(panelHandle, 'pointermove', 50, 70); pointer(panelHandle, 'pointerup', 50, 70); });
    assert.equal(last?.elements.guidePanel?.width, 90);
    assert.equal(last?.elements.guidePanel?.height, 90);
    assert.equal(last?.elements.guideCard?.width, 90);
    for (const name of ['guide-detail', 'apps', 'home']) {
      await act(async () => { screen.value = name; screen.dispatchEvent(new win.Event('change', { bubbles: true })); });
      assert.equal((messages.at(-1) as { screen: string }).screen, name);
    }
    assert.equal(last?.elements.logo?.offsetX, 10);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
