import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DesignerTextWorkspace } from '../src/components/admin/DesignerTextWorkspace';
import { makeDesignPayload } from '../src/lib/designPreview';
import { TvDisplay } from '../src/components/tv/TvDisplay';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-guide-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-guide-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-guide-bootstrap-password';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createDesignerRouter } = await import('../server/designerRouter');

test('guide editor previews and saves cards and nested sections without guest or foreign data', async () => {
  const a = db.addProperty({ name: 'A', type: 'hotel' }); const b = db.addProperty({ name: 'B', type: 'hotel' });
  const original = [{ id: 'card1', category: 'local' as const, title: 'Museum', description: 'Original' }];
  const custom = [{ id: 'history', title: 'History', description: 'Old story', children: [] }];
  db.updateProperty(a.id, { guestGuide: original, customGuide: custom, wifiPassword: 'PRIVATE-WIFI', whatsappContact: 'PRIVATE-CONTACT' });
  const beforeB = db.getPropertyById(b.id)!;
  const user = db.createUser({ email: 'guide@invalid.test', name: 'User', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const token = issueUserToken(user); const conn = db.getDb();
  conn.exec('PRAGMA ignore_check_constraints = ON');
  try { conn.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(user.id); }
  finally { conn.exec('PRAGMA ignore_check_constraints = OFF'); }
  const deliveries: string[] = []; const app = express(); app.use(express.json());
  app.use('/api/designer', createDesignerRouter(async id => { deliveries.push(id); }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: base, pretendToBeVisual: true });
  const win = dom.window; win.confirm = () => true;
  const nativeFetch = globalThis.fetch; const requests: Array<{ url: string; init?: RequestInit }> = [];
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true },
    navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
    fetch: { value: (url: string, init?: RequestInit) => { requests.push({ url, init }); return nativeFetch(new URL(url, base), init); }, configurable: true },
  });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const until = async (condition: () => boolean) => {
    for (let i = 0; i < 120; i++) { if (condition()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); }
    throw new Error('UI timeout');
  };
  const changeInput = async (element: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    const prototype = element.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value); element.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerTextWorkspace, { token }))));
    await until(() => Boolean([...win.document.querySelectorAll('button')].find(button => button.textContent === 'Карточки и разделы гида')));
    await act(async () => { [...win.document.querySelectorAll('button')].find(button => button.textContent === 'Карточки и разделы гида')!.click(); });
    const section = win.document.querySelector<HTMLElement>('section[aria-label="Редактор гида отеля"]')!;
    const frame = section.querySelector('iframe')!; const messages: unknown[] = [];
    frame.contentWindow!.postMessage = ((value: unknown) => { messages.push(value); }) as typeof frame.contentWindow.postMessage;
    const title = section.querySelector<HTMLInputElement>('input[aria-label="Название карточки 1"]')!;
    await changeInput(title, 'Museum edited');
    const description = section.querySelector<HTMLTextAreaElement>('textarea[aria-label="Описание: History"]')!;
    await changeInput(description, 'New history');
    await act(async () => { [...section.querySelectorAll('button')].find(button => button.textContent?.includes('Добавить подраздел'))!.click(); });
    assert.deepEqual(db.getPropertyById(a.id)!.guestGuide, original, 'unsaved edits never modify TV data');
    assert.deepEqual(db.getPropertyById(a.id)!.customGuide, custom);
    await act(async () => { win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frame.contentWindow, data: { type: 'hotel-tv-design-preview-ready' } })); });
    const preview = makeDesignPayload(messages.at(-1)); assert.ok(preview);
    assert.equal(preview.room.stay, null); assert.equal(preview.effectiveWifi.password, 'Пример пароля');
    assert.equal(preview.property.guestGuide[0].title, 'Museum edited');
    assert.equal(preview.property.customGuide![0].description, 'New history'); assert.equal(preview.property.customGuide![0].children.length, 1);
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE-WIFI|PRIVATE-CONTACT|Bearer/);
    const markup = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: preview, designPreviewScreen: 'guide' })));
    assert.match(markup, /Museum edited/);
    await act(async () => { section.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    await until(() => Boolean([...section.querySelectorAll('[role="status"]')].some(node => node.textContent?.includes('Гид сохранён'))));
    assert.equal(db.getPropertyById(a.id)!.guestGuide[0].title, 'Museum edited');
    assert.equal(db.getPropertyById(a.id)!.guestGuide[0].highlight, undefined, 'absent optional highlight compares correctly');
    assert.equal(db.getPropertyById(a.id)!.customGuide![0].children.length, 1);
    assert.equal(db.getPropertyById(a.id)!.wifiPassword, 'PRIVATE-WIFI'); assert.deepEqual(db.getPropertyById(b.id), beforeB);
    assert.deepEqual(deliveries, [a.id]);
    const put = requests.find(item => item.init?.method === 'PUT')!;
    assert.deepEqual(Object.keys(JSON.parse(put.init!.body as string).patch).sort(), ['customGuide', 'guestGuide']);
    assert.doesNotMatch(put.init!.body as string, /PRIVATE-WIFI|PRIVATE-CONTACT/);
    const saved = db.getPropertyById(a.id)!.guestGuide;
    await changeInput(title, 'Designer unsaved');
    db.updateProperty(a.id, { guestGuide: saved.map(item => ({ ...item, title: 'Manager edit' })) });
    await act(async () => { section.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    await until(() => Boolean([...section.querySelectorAll('[role="status"]')].some(node => node.textContent?.includes('Не удалось подтвердить сохранение'))));
    assert.equal(title.value, 'Designer unsaved'); assert.equal(db.getPropertyById(a.id)!.guestGuide[0].title, 'Manager edit');
    assert.deepEqual(deliveries, [a.id]);
    const findButton = (text: string) => [...section.querySelectorAll('button')].find(button => button.textContent === text)!;
    await act(async () => findButton('Загрузить текущий гид для сравнения').click());
    await until(() => Boolean(section.querySelector('pre[aria-label="Текущий гид на момент загрузки"]')));
    const comparison = section.querySelector('pre')!.textContent!;
    assert.match(comparison, /Manager edit/); assert.doesNotMatch(comparison, /PRIVATE-WIFI|PRIVATE-CONTACT/);
    assert.equal(title.value, 'Designer unsaved');
    win.confirm = () => false;
    await act(async () => findButton('Отбросить правки и открыть снимок').click());
    assert.equal(title.value, 'Designer unsaved');
    win.confirm = () => true;
    await act(async () => findButton('Отбросить правки и открыть снимок').click());
    assert.equal(title.value, 'Manager edit');
    await changeInput(title, 'Next designer edit');
    db.updateProperty(a.id, { guestGuide: saved.map(item => ({ ...item, title: 'Second manager edit' })) });
    await act(async () => { section.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    await until(() => Boolean([...section.querySelectorAll('[role="status"]')].some(node => node.textContent?.includes('Не удалось подтвердить сохранение'))));
    assert.equal(title.value, 'Next designer edit');
    assert.equal(db.getPropertyById(a.id)!.guestGuide[0].title, 'Second manager edit');
    assert.deepEqual(deliveries, [a.id]);
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    win.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('guide preview refuses nested forbidden fields instead of passing them to the sample', async () => {
  const { designerSampleMessage } = await import('../src/lib/designerSamplePreview');
  const view = { id: 'x', name: 'A', subtitle: '', locationLabel: '', logoText: '', fontTheme: 'heritage', defaultWelcomeNote: '' } as unknown as Parameters<typeof designerSampleMessage>[0];
  const malicious = { guestGuide: [{ id: 'x', category: 'local', title: 'T', description: '', wifiPassword: 'secret' }], customGuide: [] };
  assert.equal(designerSampleMessage(view, null, 'guide', {}, malicious as never), null);
  const forged = { type: 'hotel-tv-design-preview', screen: 'guide', tvAppearance: null, guideDraft: malicious };
  assert.equal(makeDesignPayload(forged), null);
});

test('guide cards can be added, reordered and removed locally before saving', async () => {
  const { DesignerGuideEditor } = await import('../src/components/admin/DesignerGuideEditor');
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window; win.confirm = () => true;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true },
    navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
  });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const guide = [{ id: 'old', category: 'local' as const, title: 'Original', description: 'Text' }];
  const view = { id: 'hotel', name: 'Test', subtitle: '', locationLabel: '', logoText: '', accentColor: '#123456', fontTheme: 'heritage' as const, tvAppearance: null,
    defaultWelcomeNote: '', farewellMessage: '', checkoutChecklist: [], amenities: [], houseRules: [], guestGuide: guide, customGuide: [], showWeather: true, showAmenities: true, showHouseRules: true };
  let calls = 0; let savedPatch: unknown; let savedExpected: unknown;
  try {
    await act(async () => root.render(createElement(DesignerGuideEditor, { view, onSave: async (_id, patch, expected) => {
      calls++; savedPatch = patch; savedExpected = expected;
      return { view: { ...view, ...patch }, liveUpdate: 'requested' };
    } })));
    const section = win.document.querySelector('section[aria-label="Редактор гида отеля"]')!;
    await act(async () => { [...section.querySelectorAll('button')].find(button => button.textContent === 'Добавить карточку')!.click(); });
    const name = section.querySelector<HTMLInputElement>('input[aria-label="Название карточки 2"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(name, 'New card'); name.dispatchEvent(new win.Event('input', { bubbles: true })); });
    await act(async () => { [...name.closest('div')!.querySelectorAll('button')].find(button => button.textContent === 'Выше')!.click(); });
    assert.equal(section.querySelector<HTMLInputElement>('input[aria-label="Название карточки 1"]')!.value, 'New card');
    const oldCard = section.querySelector<HTMLInputElement>('input[aria-label="Название карточки 2"]')!;
    await act(async () => { [...oldCard.closest('div')!.querySelectorAll('button')].find(button => button.textContent === 'Удалить карточку')!.click(); });
    assert.equal(section.querySelectorAll('input[aria-label^="Название карточки"]').length, 1);
    assert.equal(calls, 0); assert.equal(view.guestGuide[0].title, 'Original');
    await act(async () => { section.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(calls, 1); assert.deepEqual(savedExpected, { guestGuide: guide });
    assert.equal((savedPatch as { guestGuide: Array<{ title: string }> }).guestGuide[0].title, 'New card');
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    win.close();
  }
});

test('guide comparison rejects a different hotel and aborts pending reads on unmount', async () => {
  const { DesignerGuideEditor } = await import('../src/components/admin/DesignerGuideEditor');
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true } });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const view = { id: 'hotel', name: 'Test', subtitle: '', locationLabel: '', logoText: '', accentColor: '#123456', fontTheme: 'heritage' as const, tvAppearance: null,
    defaultWelcomeNote: '', farewellMessage: '', checkoutChecklist: [], amenities: [], houseRules: [], guestGuide: [], customGuide: [], showWeather: true, showAmenities: true, showHouseRules: true };
  let signal: AbortSignal | undefined; let release!: (value: typeof view) => void; let reads = 0;
  const onRead = (s: AbortSignal) => { signal = s; return ++reads === 1 ? Promise.resolve({ ...view, id: 'other', guestGuide: [{ id: 'x', title: 'FOREIGN', description: '', category: 'local' as const }] }) : new Promise<typeof view>(resolve => { release = resolve; }); };
  const onSave = async () => ({ view, liveUpdate: 'requested' as const });
  try {
    await act(async () => root.render(createElement(DesignerGuideEditor, { view, onRead, onSave })));
    const read = () => [...win.document.querySelectorAll('button')].find(button => button.textContent === 'Загрузить текущий гид для сравнения')!;
    await act(async () => read().click());
    assert.match(win.document.body.textContent!, /Не удалось загрузить текущий гид/);
    assert.doesNotMatch(win.document.body.textContent!, /FOREIGN/);
    await act(async () => read().click()); assert.equal(signal!.aborted, false);
    await act(async () => root.unmount()); assert.equal(signal!.aborted, true);
    await act(async () => release(view));
    assert.doesNotMatch(win.document.body.textContent!, /FOREIGN/);
  } finally {
    win.close(); for (const name of names) { const desc = old.get(name); if (desc) Object.defineProperty(globalThis, name, desc); else Reflect.deleteProperty(globalThis, name); }
  }
});
