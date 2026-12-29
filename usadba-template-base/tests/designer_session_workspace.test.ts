import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../src/App';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-session-ui-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-session-ui-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-bootstrap-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { createGenerationLabRouter } = await import('../experiments/designer-generation-router');
const { createApp } = await import('../server/index');

test('pilot UI route signs in against synthetic API, retries logout and ignores stale 401 responses', async () => {
  const hotel = db.addProperty({ name: 'Own hotel', type: 'hotel' }); const other = db.addProperty({ name: 'Foreign hotel', type: 'hotel' });
  db.updateProperty(hotel.id, { wifiPassword: 'PRIVATE-WIFI' });
  const manager = db.createUser({ email: 'ui-manager@invalid.test', name: 'Manager', password: 'manager-password-123', role: 'manager', propertyId: hotel.id });
  const conn = db.getDb(); conn.exec('BEGIN IMMEDIATE');
  try {
    for (const file of ['designer-role-schema-candidate.sql', 'designer-session-schema-candidate.sql', 'designer-session-generation-candidate.sql']) conn.exec(fs.readFileSync(path.resolve('experiments', file), 'utf8'));
    conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')"); conn.exec('COMMIT');
  } catch (error) { conn.exec('ROLLBACK'); throw error; }
  const designer = createDesignerAccount(manager.id, hotel.id, { email: 'ui-designer@invalid.test', name: 'Designer', password: 'designer-password-123' });
  const app = createApp({ designerPilotRouter: onCommitted => createGenerationLabRouter({ readCurrent: () => 'gen_11111111111111111111111111111111' }, onCommitted) }).app;
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: base, pretendToBeVisual: true });
  const win = dom.window; const nativeFetch = globalThis.fetch; const requests: Array<{ url: string; init?: RequestInit }> = [];
  let failLogout = false; let delaySave = false; let finishSave: ((response: Response) => void) | undefined;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true },
    HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
    fetch: { value: (url: string, init?: RequestInit) => {
      requests.push({ url, init });
      if (url === '/api/designer/logout' && failLogout) return Promise.reject(new Error('offline'));
      if (url === '/api/designer/view' && init?.method === 'PUT' && delaySave) return new Promise<Response>(resolve => { finishSave = resolve; });
      return nativeFetch(new URL(url, base), init);
    }, configurable: true },
  });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100; i++) { if (check()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); }
    throw new Error('UI timeout');
  };
  const input = (label: string) => win.document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const setInput = async (element: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  const submit = async () => act(async () => { win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
  const click = async (label: string) => act(async () => {
    const button = [...win.document.querySelectorAll('button')].find(element => element.textContent === label);
    assert.ok(button, `button ${label} exists`); button.click();
  });
  const signIn = async (password: string) => {
    await until(() => Boolean(input('Пароль')));
    await setInput(input('Адрес электронной почты')!, designer.email);
    await setInput(input('Пароль')!, password); await submit();
  };
  const active = () => Boolean(input('Название отеля'));
  try {
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/designer'] }, createElement(AppRoutes, { designerPilotUi: true }))));
    await signIn('wrong-password'); await until(() => Boolean(win.document.querySelector('[role="alert"]')));
    assert.equal(input('Пароль')!.value, '', 'password is cleared after failed submit');
    await signIn('designer-password-123'); await until(active);
    assert.equal(input('Название отеля')!.value, 'Own hotel');
    assert.doesNotMatch(win.document.body.textContent!, /PRIVATE-WIFI|Foreign hotel|designer-password/);
    assert.equal(win.localStorage.length, 0); assert.equal(win.sessionStorage.length, 0); assert.equal(win.document.cookie, '');
    const firstView = requests.find(r => r.url === '/api/designer/view')!;
    const firstToken = (firstView.init!.headers as Record<string, string>).Authorization.slice('Bearer '.length);
    assert.match(firstToken, /^dls_/); assert.ok(requests.every(r => !r.url.includes(firstToken)));
    assert.equal(firstView.init!.credentials, 'omit'); assert.equal(firstView.init!.cache, 'no-store'); assert.equal(firstView.init!.redirect, 'error');
    await click('Выйти'); assert.ok(active(), 'confirmation keeps editor until confirmed');
    failLogout = true; await click('Подтвердить выход');
    await until(() => win.document.body.textContent!.includes('отзыв сессии на сервере не подтверждён'));
    assert.equal(active(), false, 'hotel view disappears even if logout fails');
    assert.equal((await nativeFetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${firstToken}` } })).status, 200, 'failure was not reported as revocation');
    failLogout = false; await click('Повторить выход'); await until(() => Boolean(input('Пароль')));
    assert.equal((await nativeFetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${firstToken}` } })).status, 401);
    await signIn('designer-password-123'); await until(active);
    conn.prepare('DELETE FROM designer_lab_sessions WHERE user_id=?').run(designer.id);
    await click('Изображения отеля');
    await until(() => Boolean(input('Пароль')));
    assert.match(win.document.body.textContent!, /Доступ больше не подтверждён/);
    assert.equal(active(), false, 'a 401 from media closes the workspace');
    await signIn('designer-password-123'); await until(active);
    delaySave = true; await setInput(input('Название отеля')!, 'Draft'); await submit(); await until(() => Boolean(finishSave));
    await click('Выйти'); await click('Подтвердить выход'); await until(() => Boolean(input('Пароль')));
    await signIn('designer-password-123'); await until(active);
    await act(async () => { finishSave!(new Response('{}', { status: 401, headers: { 'Content-Type': 'application/json' } })); await Promise.resolve(); });
    assert.equal(active(), true, 'late 401 from prior session must not close the new workspace');
    assert.equal(input('Название отеля')!.value, 'Own hotel');
    delaySave = false;
    conn.prepare('DELETE FROM designer_lab_sessions WHERE user_id=?').run(designer.id);
    await setInput(input('Название отеля')!, 'Denied draft'); await submit(); await until(() => Boolean(input('Пароль')));
    assert.match(win.document.body.textContent!, /отзыв сессии на сервере не подтверждён/);
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Own hotel');
    assert.equal(db.getPropertyById(other.id)!.name, 'Foreign hotel');
    assert.equal(win.localStorage.length, 0); assert.equal(win.sessionStorage.length, 0);
  } finally {
    finishSave?.(new Response('{}', { status: 401 })); await act(async () => root.unmount());
    for (const name of names) { const descriptor = old.get(name); if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name]; }
    dom.window.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('login timeout returns to sign-in and ignores a late success', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://synthetic.invalid', pretendToBeVisual: true });
  const win = dom.window; const realSetTimeout = win.setTimeout.bind(win); const realClearTimeout = win.clearTimeout.bind(win);
  let timeout: (() => void) | undefined; let finish: ((response: Response) => void) | undefined;
  win.setTimeout = ((handler: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (ms === 10_000 && typeof handler === 'function') { timeout = () => handler(...args); return 2_000_000_000; }
    return realSetTimeout(handler, ms, ...args);
  }) as typeof win.setTimeout;
  win.clearTimeout = ((id?: number) => { if (id !== 2_000_000_000) realClearTimeout(id); }) as typeof win.clearTimeout;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true },
    HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
    fetch: { value: () => new Promise<Response>(resolve => { finish = resolve; }), configurable: true },
  });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/designer'] }, createElement(AppRoutes, { designerPilotUi: true }))));
    const email = win.document.querySelector<HTMLInputElement>('input[aria-label="Адрес электронной почты"]')!;
    const password = win.document.querySelector<HTMLInputElement>('input[aria-label="Пароль"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(email, 'synthetic@invalid.test');
      email.dispatchEvent(new win.Event('input', { bubbles: true }));
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(password, 'synthetic-password');
      password.dispatchEvent(new win.Event('input', { bubbles: true }));
      win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    assert.ok(timeout); assert.ok(finish); assert.equal(password.value, '');
    await act(async () => { timeout!(); await Promise.resolve(); });
    assert.match(win.document.body.textContent!, /Не удалось подтвердить вход/);
    await act(async () => { finish!(new Response(JSON.stringify({ token: `dls_${'a'.repeat(43)}` }), { status: 200, headers: { 'Content-Type': 'application/json' } })); await Promise.resolve(); });
    assert.ok(win.document.querySelector('input[aria-label="Пароль"]'));
    assert.equal(win.document.querySelector('input[aria-label="Название отеля"]'), null);
  } finally {
    await act(async () => root.unmount());
    for (const name of names) { const descriptor = old.get(name); if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name]; }
    dom.window.close();
  }
});
