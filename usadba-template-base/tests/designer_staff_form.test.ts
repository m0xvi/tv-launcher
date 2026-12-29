import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { StaffManagementPanel } from '../src/components/admin/StaffManagementPanel';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-staff-ui-'));
process.env.DB_PATH = path.join(tmp, 'fixture.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'synthetic-designer-ui-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-bootstrap-password';
const db = await import('../server/db'); const { createApp } = await import('../server/index');
const { issueUserToken } = await import('../server/auth'); const { applyDesignerRolePilot } = await import('../server/designerRoleMigrationPilot');
const { createGenerationLabRouter } = await import('../experiments/designer-generation-router');

test('staff form creates and revokes a scoped designer through the pilot API', async () => {
  const own = db.addProperty({ name: 'Synthetic own', type: 'hotel' }); const other = db.addProperty({ name: 'Synthetic other', type: 'hotel' });
  const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'synthetic-manager-password', role: 'manager', propertyId: own.id });
  assert.deepEqual(applyDesignerRolePilot(db.getDb(), path.resolve('db/migrations'), { enabled: true, isolatedCopyConfirmed: true, includeSessionSchema: true }), { ok: true, committed: true });
  const app = createApp({ designerPilotRouter: notify => createGenerationLabRouter({ readCurrent: () => 'gen_11111111111111111111111111111111' }, notify) }).app;
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dom = new JSDOM('<div id="root"></div>', { url: base, pretendToBeVisual: true }); const win = dom.window;
  const nativeFetch = globalThis.fetch;
  const requests: Array<{url: string; method: string}> = [];
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true },
    HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
    fetch: { value: (url: string, init?: RequestInit) => { requests.push({ url, method: init?.method || 'GET' }); return nativeFetch(new URL(url, base), init); }, configurable: true },
  });
  win.localStorage.setItem('smart_hotel_tv_auth_token', issueUserToken(manager));
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const until = async (check: () => boolean) => { for (let i = 0; i < 100; i++) { if (check()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); } throw new Error('UI timeout'); };
  const input = (label: string) => win.document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const setInput = async (label: string, value: string) => act(async () => { const element = input(label); Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(element, value); element.dispatchEvent(new win.Event('input', { bubbles: true })); });
  const click = async (label: string) => act(async () => { const button = [...win.document.querySelectorAll('button')].find(item => item.textContent === label); assert.ok(button); button.click(); });
  try {
    await act(async () => root.render(createElement(StaffManagementPanel, { currentUser: manager, users: [manager], properties: [own, other], onUpdated: () => {}, designerPilotUi: true })));
    assert.equal(win.document.querySelectorAll('form').length, 1);
    assert.doesNotMatch(win.document.body.textContent!, /Synthetic other/);
    const role = win.document.querySelector<HTMLSelectElement>('select[aria-label="Роль сотрудника"]')!;
    await act(async () => { role.value = 'designer'; role.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(input('Пароль сотрудника').minLength, 12);
    await setInput('Имя сотрудника', 'Synthetic Designer'); await setInput('Почта сотрудника', 'designer@invalid.test'); await setInput('Пароль сотрудника', 'synthetic-designer-password');
    await act(async () => { win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(input('Пароль сотрудника').value, '');
    await until(() => win.document.querySelector('tbody')!.textContent!.includes('designer@invalid.test'));
    assert.match(win.document.querySelector('tbody')!.textContent!, /Дизайнер/);
    assert.doesNotMatch(win.document.body.textContent!, /synthetic-designer-password/);
    assert.doesNotMatch(JSON.stringify(win.localStorage), /synthetic-designer-password/);
    await click('Отключить'); await click('Подтвердить отключение');
    await until(() => win.document.body.textContent!.includes('отключён'));
    const user = db.getDb().prepare("SELECT is_active FROM users WHERE email='designer@invalid.test'").get() as {is_active: number};
    assert.equal(user.is_active, 0);
    assert.ok(requests.some(request => request.method === 'POST' && request.url === `/api/admin/designer-accounts/${own.id}`));
    assert.ok(!requests.some(request => request.url === `/api/admin/designer-accounts/${other.id}`));

    await act(async () => root.render(createElement(StaffManagementPanel, { currentUser: manager, users: [manager], properties: [own, other], onUpdated: () => {}, designerPilotUi: false })));
    assert.doesNotMatch(win.document.querySelector<HTMLSelectElement>('select[aria-label="Роль сотрудника"]')!.textContent!, /Дизайнер/);
    await setInput('Имя сотрудника', 'Synthetic Reception'); await setInput('Почта сотрудника', 'reception@invalid.test'); await setInput('Пароль сотрудника', 'synthetic-reception-password');
    await act(async () => { win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    await until(() => Boolean(db.getDb().prepare("SELECT 1 FROM users WHERE email='reception@invalid.test'").get()));
    assert.ok(requests.some(request => request.method === 'POST' && request.url === '/api/admin/users'));

    const superAdmin = db.createUser({ email: 'super@invalid.test', name: 'Super', password: 'synthetic-super-password', role: 'super_admin', propertyId: null });
    win.localStorage.setItem('smart_hotel_tv_auth_token', issueUserToken(superAdmin));
    await act(async () => root.render(createElement(StaffManagementPanel, { currentUser: superAdmin, users: [superAdmin], properties: [own, other], onUpdated: () => {}, designerPilotUi: true })));
    const superRole = win.document.querySelector<HTMLSelectElement>('select[aria-label="Роль сотрудника"]')!;
    await act(async () => { superRole.value = 'designer'; superRole.dispatchEvent(new win.Event('change', { bubbles: true })); });
    const propertySelect = win.document.querySelector<HTMLSelectElement>('select[aria-label="Объект сотрудника"]')!;
    await act(async () => { propertySelect.value = other.id; propertySelect.dispatchEvent(new win.Event('change', { bubbles: true })); });
    await setInput('Имя сотрудника', 'Other Designer'); await setInput('Почта сотрудника', 'other-designer@invalid.test'); await setInput('Пароль сотрудника', 'synthetic-other-password');
    await act(async () => { win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    await until(() => win.document.querySelector('tbody')!.textContent!.includes('other-designer@invalid.test'));
    assert.ok(requests.some(request => request.method === 'POST' && request.url === `/api/admin/designer-accounts/${other.id}`));
    const scoped = db.getDb().prepare("SELECT property_id FROM users WHERE email='other-designer@invalid.test'").get() as {property_id: string};
    assert.equal(scoped.property_id, other.id);
  } finally {
    await act(async () => root.unmount());
    for (const name of names) { const descriptor = previous.get(name); if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name]; }
    dom.window.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
