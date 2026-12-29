import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { DesignerPilotAccounts } from '../src/components/admin/DesignerPilotAccounts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-account-ui-'));
process.env.DB_PATH = path.join(tmp, 'fixture.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'synthetic-designer-ui-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-bootstrap-password';
const db = await import('../server/db'); const { createApp } = await import('../server/index');
const { issueUserToken } = await import('../server/auth'); const { applyDesignerRolePilot } = await import('../server/designerRoleMigrationPilot');
const { createGenerationLabRouter } = await import('../experiments/designer-generation-router');

test('pilot admin panel creates and revokes a synthetic account without retaining its password', async () => {
  const own = db.addProperty({ name: 'Synthetic own', type: 'hotel' }); const other = db.addProperty({ name: 'Synthetic other', type: 'hotel' });
  const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'synthetic-manager-password', role: 'manager', propertyId: own.id });
  assert.deepEqual(applyDesignerRolePilot(db.getDb(), path.resolve('db/migrations'), { enabled: true, isolatedCopyConfirmed: true, includeSessionSchema: true }), { ok: true, committed: true });
  const app = createApp({ designerPilotRouter: notify => createGenerationLabRouter({ readCurrent: () => 'gen_11111111111111111111111111111111' }, notify) }).app;
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dom = new JSDOM('<div id="root"></div>', { url: base, pretendToBeVisual: true }); const win = dom.window;
  const nativeFetch = globalThis.fetch;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true },
    HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
    fetch: { value: (url: string, init?: RequestInit) => nativeFetch(new URL(url, base), init), configurable: true },
  });
  win.localStorage.setItem('smart_hotel_tv_auth_token', issueUserToken(manager));
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const until = async (check: () => boolean) => { for (let i = 0; i < 100; i++) { if (check()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); } throw new Error('UI timeout'); };
  const input = (label: string) => win.document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const setInput = async (label: string, value: string) => act(async () => { const element = input(label); Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(element, value); element.dispatchEvent(new win.Event('input', { bubbles: true })); });
  const click = async (label: string) => act(async () => { const button = [...win.document.querySelectorAll('button')].find(item => item.textContent === label); assert.ok(button); button.click(); });
  try {
    await act(async () => root.render(createElement(DesignerPilotAccounts, { currentUser: manager, properties: [own, other] })));
    assert.doesNotMatch(win.document.querySelector('select')!.textContent!, /Synthetic other/);
    await setInput('Имя дизайнера', 'Synthetic Designer'); await setInput('Почта дизайнера', 'designer@invalid.test'); await setInput('Пароль дизайнера', 'synthetic-designer-password');
    await act(async () => { win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(input('Пароль дизайнера').value, '');
    await until(() => win.document.body.textContent!.includes('designer@invalid.test'));
    assert.doesNotMatch(win.document.body.textContent!, /synthetic-designer-password/);
    assert.doesNotMatch(JSON.stringify(win.localStorage), /synthetic-designer-password/);
    await click('Отключить'); await click('Подтвердить отключение');
    await until(() => win.document.body.textContent!.includes('отключён'));
    const user = db.getDb().prepare("SELECT is_active FROM users WHERE email='designer@invalid.test'").get() as {is_active: number};
    assert.equal(user.is_active, 0);
  } finally {
    await act(async () => root.unmount());
    for (const name of names) { const descriptor = previous.get(name); if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name]; }
    dom.window.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
