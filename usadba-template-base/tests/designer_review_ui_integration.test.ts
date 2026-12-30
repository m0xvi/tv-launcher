import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { DesignerSessionWorkspace } from '../src/components/admin/DesignerSessionWorkspace';
import { DesignerDraftReviewPanel } from '../src/components/admin/DesignerDraftReviewPanel';
import { listDesignerDraftReviews, reviewDesignerDraft } from '../src/lib/designerDraftReviewApi';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-review-ui-'));
process.env.DB_PATH = path.join(dir, 'test.db'); process.env.UPLOADS_DIR = path.join(dir, 'uploads');
process.env.JWT_SECRET = 'synthetic-review-ui-secret-0123456789'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-review-ui-password';
const db = await import('../server/db'); const { createApp } = await import('../server/index');
const { applyDesignerRolePilot, migrateDesignerDraftSchema } = await import('../server/designerRoleMigrationPilot');
const { createDesignerFontNamesSchema } = await import('../server/designerFontNames');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { createReviewGenerationRouter } = await import('../experiments/designer-review-generation-router');
const { createDesignerDraftAdminRouter } = await import('../experiments/designer-draft-admin-router');
const { issueUserToken } = await import('../server/auth');

test('connected designer and administrator interfaces review a text draft end to end', async () => {
  const hotel = db.addProperty({ name: 'Исходный отель', type: 'hotel' });
  const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'test-password-123', role: 'manager', propertyId: hotel.id });
  const conn = db.getDb(); const migrations = path.resolve('db/migrations');
  assert.equal(applyDesignerRolePilot(conn, migrations, { enabled: true, isolatedCopyConfirmed: true, includeSessionSchema: true }).ok, true);
  conn.exec('BEGIN IMMEDIATE'); createDesignerFontNamesSchema(conn); conn.exec('COMMIT'); migrateDesignerDraftSchema(conn, migrations);
  createDesignerAccount(manager.id, hotel.id, { email: 'designer@invalid.test', name: 'Designer', password: 'test-password-123' });
  const fontId = 'font-0123456789abcdef0123456789abcdef';
  conn.prepare('INSERT INTO tv_fonts VALUES (?,?,?,?,?)').run(fontId, hotel.id, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
  conn.prepare('INSERT INTO designer_font_names VALUES (?,?)').run(fontId, 'Прежний шрифт');
  const app = createApp({ designerPilotRouter: () => createReviewGenerationRouter({ readCurrent: () => 'gen_11111111111111111111111111111111' }), designerReviewAdminRouter: onCommitted => createDesignerDraftAdminRouter(onCommitted) }).app;
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dom = new JSDOM('<div id="root"></div>', { url: base, pretendToBeVisual: true }); const win = dom.window; win.confirm = () => true;
  const nativeFetch = globalThis.fetch; const calls: string[] = [];
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, localStorage: { value: win.localStorage, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true }, fetch: { value: (url: string, init?: RequestInit) => { calls.push(`${init?.method ?? 'GET'} ${url}`); return nativeFetch(new URL(url, base), init); }, configurable: true } });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const until = async (check: () => boolean) => { for (let i = 0; i < 100; i++) { if (check()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); } throw new Error('UI timeout'); };
  const input = (label: string) => win.document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const set = async (label: string, value: string) => act(async () => { const node = input(label)!; Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(node, value); node.dispatchEvent(new win.Event('input', { bubbles: true })); });
  const button = (label: string) => [...win.document.querySelectorAll('button')].find(b => b.textContent?.includes(label));
  const click = async (label: string) => act(async () => { const node = button(label); assert.ok(node, label); node.click(); });
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerSessionWorkspace))));
    await set('Адрес электронной почты', 'designer@invalid.test'); await set('Пароль', 'test-password-123');
    await act(async () => win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })));
    await until(() => !!input('Название шаблона'));
    await until(() => !win.document.querySelector('fieldset')!.disabled);
    await set('Название шаблона', 'Осенний'); await set('Название отеля', 'Обновлённый отель');
    await click('Библиотека шрифтов'); await until(() => win.document.body.textContent!.includes('Прежний шрифт'));
    assert.equal(button('Применить'), undefined); assert.equal(button('Удалить'), undefined);
    await click('Переименовать'); await set('Название шрифта 1', 'Новый шрифт'); await click('Сохранить название');
    await until(() => win.document.body.textContent!.includes('Название шрифта сохранено'));
    assert.equal((conn.prepare('SELECT display_name FROM designer_font_names WHERE font_id=?').get(fontId) as { display_name: string }).display_name, 'Новый шрифт');
    await click('Шаблоны'); assert.equal(input('Название отеля')!.value, 'Обновлённый отель');
    await click('Сохранить черновик'); await until(() => !!button('Отправить на рассмотрение'));
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Исходный отель');
    await click('Отправить на рассмотрение'); await until(() => win.document.body.textContent!.includes('Шаблон отправлен на рассмотрение'));
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Исходный отель');
    assert.ok(!calls.some(call => call === 'PUT /api/designer/view'));
    win.localStorage.setItem('smart_hotel_tv_auth_token', issueUserToken(manager));
    await act(async () => root.render(createElement(DesignerDraftReviewPanel, { propertyId: hotel.id, list: listDesignerDraftReviews, review: reviewDesignerDraft })));
    await until(() => !!button('Осенний')); await click('Осенний');
    assert.match(win.document.querySelector('table')!.textContent!, /Исходный отель/); assert.match(win.document.querySelector('table')!.textContent!, /Обновлённый отель/);
    await click('Одобрить и применить'); await until(() => win.document.body.textContent!.includes('Предложение одобрено и сохранено'));
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Обновлённый отель');
  } finally {
    await act(async () => root.unmount()); for (const [name, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    win.close(); await new Promise<void>(resolve => server.close(() => resolve())); db.resetDbConnection(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
