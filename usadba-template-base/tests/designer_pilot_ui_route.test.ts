import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppRoutes } from '../src/App';

function Location() { return createElement('output', { 'data-location': true }, useLocation().pathname); }

test('designer route is absent by default and appears only with explicit UI option', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://example.test/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true },
    navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
  });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100; i++) { if (check()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); }); }
    throw new Error('route timeout');
  };
  try {
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/designer'], key: 'off' }, createElement(Location), createElement(AppRoutes, { adminElement: createElement('div', null, 'Admin') }))));
    await until(() => win.document.querySelector('[data-location]')?.textContent === '/admin');
    assert.equal(win.document.querySelector('input[aria-label="Пароль"]'), null);
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/designer'], key: 'on' }, createElement(Location), createElement(AppRoutes, { designerPilotUi: true }))));
    await until(() => Boolean(win.document.querySelector('input[aria-label="Пароль"]')));
    assert.equal(win.document.querySelector('[data-location]')?.textContent, '/designer');
    assert.match(win.document.body.textContent!, /Пилотная версия/);
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    for (const name of names) { const descriptor = previous.get(name); if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name]; }
  }
});
