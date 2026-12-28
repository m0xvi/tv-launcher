import { assignTestDesigner } from './helpers/designerFixture';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { DesignerTextWorkspace } from '../src/components/admin/DesignerTextWorkspace';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-sync-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-sync-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-bootstrap-password';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createDesignerRouter } = await import('../server/designerRouter');

test('workspace synchronizes saved fields without overwriting drafts or newer concurrent saves', async () => {
  const a = db.addProperty({ name: 'Original hotel', type: 'hotel' }); const b = db.addProperty({ name: 'Other hotel', type: 'hotel' });
  db.updateProperty(a.id, { guestGuide: [{ id: 'card1', category: 'local', title: 'Original card', description: 'Original' }], customGuide: [], wifiPassword: 'PRIVATE-WIFI' });
  const user = db.createUser({ email: 'designer-sync@invalid.test', name: 'Designer', password: 'designer-password-123', role: 'manager', propertyId: a.id });
  const otherUser = db.createUser({ email: 'designer-other@invalid.test', name: 'Other', password: 'designer-password-123', role: 'manager', propertyId: b.id });
  const token = issueUserToken(user); const otherToken = issueUserToken(otherUser); const conn = db.getDb(); assignTestDesigner(conn, user.id); assignTestDesigner(conn, otherUser.id);
  let deliveries = 0; let blockNext = false; let firstStarted: (() => void) | undefined; let release: (() => void) | undefined;
  const app = express(); app.use(express.json()); app.use('/api/designer', createDesignerRouter(async () => {
    deliveries++; if (deliveries === 1 || blockNext) { blockNext = false; firstStarted?.(); await new Promise<void>(resolve => { release = resolve; }); }
  }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: base, pretendToBeVisual: true });
  const win = dom.window; const nativeFetch = globalThis.fetch;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true },
    HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
    fetch: { value: (url: string, init?: RequestInit) => nativeFetch(new URL(url, base), init), configurable: true },
  });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 120; i++) { if (check()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); }
    throw new Error('UI timeout');
  };
  const input = (label: string) => win.document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const setInput = async (element: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  const submit = async (section: HTMLElement) => act(async () => { section.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerTextWorkspace, { token }))));
    await until(() => Boolean(input('Название отеля')));
    await act(async () => { [...win.document.querySelectorAll('button')].find(button => button.textContent === 'Карточки и разделы гида')!.click(); });
    const text = win.document.querySelector<HTMLElement>('section[aria-label="Редактор текстов отеля"]')!;
    const appearance = win.document.querySelector<HTMLElement>('section[aria-label="Редактор оформления ТВ"]')!;
    const guide = win.document.querySelector<HTMLElement>('section[aria-label="Редактор гида отеля"]')!;
    const appearanceFrame = appearance.querySelector('iframe')!; const guideFrame = guide.querySelector('iframe')!;
    const appearanceMessages: Array<Record<string, any>> = []; const guideMessages: Array<Record<string, any>> = [];
    appearanceFrame.contentWindow!.postMessage = ((value: Record<string, any>) => { appearanceMessages.push(value); }) as typeof appearanceFrame.contentWindow.postMessage;
    guideFrame.contentWindow!.postMessage = ((value: Record<string, any>) => { guideMessages.push(value); }) as typeof guideFrame.contentWindow.postMessage;
    await setInput(input('Название карточки 1')!, 'Unsaved guide draft');
    await setInput(input('Размер приветственного заголовка, число')!, '56');
    await setInput(input('Название отеля')!, 'Saved hotel');
    const ready = new Promise<void>(resolve => { firstStarted = resolve; });
    await submit(text); await ready;
    assert.equal(db.getPropertyById(a.id)!.name, 'Saved hotel', 'first write committed before delayed response');
    assert.equal(db.getPropertyById(a.id)!.tvAppearance, null);
    assert.equal(input('Название карточки 1')!.value, 'Unsaved guide draft');
    await submit(appearance);
    await until(() => Boolean(appearance.querySelector('[role="status"]')?.textContent?.includes('Оформление сохранено')));
    assert.equal(db.getPropertyById(a.id)!.tvAppearance?.elements.heading?.fontSize, 56);
    assert.equal(guideMessages.at(-1)?.tvAppearance?.elements?.heading?.fontSize, 56, 'guide preview receives saved appearance');
    assert.equal(guideMessages.at(-1)?.guideDraft?.guestGuide?.[0]?.title, 'Unsaved guide draft');
    await act(async () => { release!(); });
    await until(() => Boolean(text.querySelector('[role="status"]')?.textContent?.includes('Изменения сохранены')));
    assert.equal(appearanceMessages.at(-1)?.name, 'Saved hotel', 'appearance preview receives saved text');
    assert.equal(appearanceMessages.at(-1)?.tvAppearance?.elements?.heading?.fontSize, 56);
    assert.equal(guideMessages.at(-1)?.name, 'Saved hotel');
    assert.equal(guideMessages.at(-1)?.tvAppearance?.elements?.heading?.fontSize, 56, 'older text response cannot restore stale appearance');
    assert.equal(input('Название карточки 1')!.value, 'Unsaved guide draft');
    assert.equal(input('Размер приветственного заголовка, число')!.value, '56');
    assert.equal(db.getPropertyById(a.id)!.guestGuide[0].title, 'Original card', 'guide draft stays local');
    assert.equal(db.getPropertyById(a.id)!.wifiPassword, 'PRIVATE-WIFI'); assert.equal(db.getPropertyById(b.id)!.name, 'Other hotel');
    assert.doesNotMatch(JSON.stringify([appearanceMessages, guideMessages]), /PRIVATE-WIFI|Other hotel|Bearer/);
    await submit(guide);
    await until(() => Boolean(guide.querySelector('[role="status"]')?.textContent?.includes('Гид сохранён')));
    assert.equal(db.getPropertyById(a.id)!.guestGuide[0].title, 'Unsaved guide draft');
    assert.equal(db.getPropertyById(a.id)!.tvAppearance?.elements.heading?.fontSize, 56);
    blockNext = true; const again = new Promise<void>(resolve => { firstStarted = resolve; });
    await setInput(input('Название отеля')!, 'Old delayed save'); await submit(text); await again;
    db.updateProperty(a.id, { name: 'Newer external name' });
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerTextWorkspace, { token: otherToken }))));
    await until(() => input('Название отеля')?.value === 'Other hotel');
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerTextWorkspace, { token }))));
    await until(() => input('Название отеля')?.value === 'Newer external name');
    const newFrame = win.document.querySelector<HTMLIFrameElement>('iframe[title="Образец оформления ТВ"]')!;
    const newMessages: Array<Record<string, any>> = [];
    newFrame.contentWindow!.postMessage = ((value: Record<string, any>) => { newMessages.push(value); }) as typeof newFrame.contentWindow.postMessage;
    await act(async () => { release!(); await new Promise(resolve => setTimeout(resolve, 50)); });
    assert.equal(input('Название отеля')!.value, 'Newer external name', 'old response cannot overwrite a reloaded session');
    assert.ok(newMessages.every(message => message.name !== 'Old delayed save'));
    assert.equal(db.getPropertyById(a.id)!.name, 'Newer external name');
  } finally {
    release?.(); await act(async () => root.unmount());
    for (const name of names) { const descriptor = old.get(name); if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name]; }
    dom.window.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
