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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-workspace-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-workspace-test-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'designer-workspace-bootstrap-password';
const db = await import('../server/db');
const { issueUserToken } = await import('../server/auth');
const { createDesignerRouter } = await import('../server/designerRouter');
const { createDesignerMediaRouter } = await import('../server/designerMediaRouter');
const { reencodeUploadedImage } = await import('../server/images');

test('experimental workspace uses scoped HTTP, preserves edits on conflict and reports delivery failure', async () => {
  const hotel = db.addProperty({ name: 'Hotel A', type: 'hotel' });
  const other = db.addProperty({ name: 'Hotel B', type: 'hotel' });
  db.updateProperty(hotel.id, { wifiPassword: 'secret-wifi', whatsappContact: 'secret-contact' });
  const user = db.createUser({ email: 'workspace@invalid.test', name: 'Person', password: 'test-password-123', role: 'manager', propertyId: hotel.id });
  const token = issueUserToken(user); const conn = db.getDb();
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR!, 'logo.png'), 'preview fixture');
  const logo = db.createMediaAsset({ propertyId: hotel.id, roomId: null, category: 'logo', filename: 'logo.png', mimeType: 'image/png', sizeBytes: 15, isPrivate: false });
  const background = db.createMediaAsset({ propertyId: hotel.id, roomId: null, category: 'background', filename: 'bg.png', mimeType: 'image/png', sizeBytes: 15, isPrivate: false });
  const ornament = db.createMediaAsset({ propertyId: hotel.id, roomId: null, category: 'other', filename: 'ornament.png', mimeType: 'image/png', sizeBytes: 15, isPrivate: false });
  const foreignLogo = db.createMediaAsset({ propertyId: other.id, roomId: null, category: 'logo', filename: 'other.png', mimeType: 'image/png', sizeBytes: 15, isPrivate: false });
  conn.exec('PRAGMA ignore_check_constraints = ON');
  try { conn.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(user.id); }
  finally { conn.exec('PRAGMA ignore_check_constraints = OFF'); }
  let failDelivery = false; const deliveries: string[] = [];
  const app = express(); app.use(express.json());
  app.use('/api/designer', createDesignerRouter(async id => { deliveries.push(id); if (failDelivery) throw new Error('delivery failed'); }));
  app.use('/api/designer', createDesignerMediaRouter(reencodeUploadedImage, async id => { deliveries.push(id); }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: base, pretendToBeVisual: true });
  const win = dom.window; const nativeFetch = globalThis.fetch; const requests: Array<{ url: string; init?: RequestInit }> = [];
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true },
    navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
    fetch: { value: (url: string, init?: RequestInit) => { requests.push({ url, init }); return nativeFetch(new URL(url, base), init); }, configurable: true },
  });
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100; i++) { if (check()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); }
    throw new Error('UI timeout');
  };
  const field = () => win.document.querySelector<HTMLInputElement>('input[aria-label="Название отеля"]');
  const change = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
    field()!.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  const submit = async () => act(async () => { win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerTextWorkspace, { token }))));
    await until(() => Boolean(field())); assert.equal(field()!.value, 'Hotel A');
    assert.doesNotMatch(win.document.body.textContent!, /secret-wifi|secret-contact/);
    assert.equal(requests[0].url, '/api/designer/view');
    await change('Saved by designer');
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Hotel A');
    failDelivery = true; await submit();
    await until(() => Boolean(win.document.querySelector('[role="status"]')?.textContent?.includes('отправка обновления ТВ не удалась')));
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Saved by designer');
    assert.equal(db.getPropertyById(hotel.id)!.wifiPassword, 'secret-wifi');
    assert.equal(db.getPropertyById(other.id)!.name, 'Hotel B'); assert.deepEqual(deliveries, [hotel.id]);
    const put = requests.find(r => r.init?.method === 'PUT')!;
    assert.deepEqual(JSON.parse(put.init!.body as string), { patch: { name: 'Saved by designer' }, expected: { name: 'Hotel A' } });
    assert.equal((put.init!.headers as Record<string, string>).Authorization, `Bearer ${token}`);
    assert.equal(put.url.includes(token), false);
    await change('Designer draft');
    db.updateProperty(hotel.id, { name: 'Manager edit' });
    failDelivery = false; await submit();
    await until(() => Boolean(win.document.querySelector('[role="status"]')?.textContent?.includes('Не удалось подтвердить сохранение')));
    assert.equal(field()!.value, 'Designer draft');
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Manager edit');
    assert.deepEqual(deliveries, [hotel.id], 'conflict does not send an update');

    const visual = win.document.querySelector<HTMLElement>('section[aria-label="Редактор оформления ТВ"]')!;
    const number = visual.querySelector<HTMLInputElement>('input[aria-label="Размер приветственного заголовка, число"]')!;
    const range = visual.querySelector<HTMLInputElement>('input[aria-label="Размер приветственного заголовка, ползунок"]')!;
    const inputValue = async (element: HTMLInputElement, value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(element, value);
      element.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    await inputValue(number, '5'); assert.equal(number.value, '5', 'intermediate invalid numeric input can be edited'); assert.equal(range.value, '72');
    await inputValue(number, '56'); assert.equal(range.value, '56');
    await inputValue(range, '58'); assert.equal(number.value, '58');
    await inputValue(visual.querySelector<HTMLInputElement>('input[aria-label="Горизонтальный сдвиг"]')!, '4.5');
    assert.equal(db.getPropertyById(hotel.id)!.tvAppearance, null, 'preview does not write');
    const frame = visual.querySelector('iframe')!; const messages: unknown[] = [];
    frame.contentWindow!.postMessage = ((value: unknown) => { messages.push(value); }) as typeof frame.contentWindow.postMessage;
    await act(async () => { win.dispatchEvent(new win.MessageEvent('message', { origin: win.location.origin, source: frame.contentWindow, data: { type: 'hotel-tv-design-preview-ready' } })); });
    assert.match(JSON.stringify(messages.at(-1)), /"fontSize":58/);
    assert.doesNotMatch(JSON.stringify(messages), /secret-wifi|secret-contact|Bearer/);
    await act(async () => { visual.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    await until(() => Boolean(visual.querySelector('[role="status"]')?.textContent?.includes('Оформление сохранено')));
    assert.equal(db.getPropertyById(hotel.id)!.tvAppearance!.elements.heading!.fontSize, 58);
    assert.equal(db.getPropertyById(hotel.id)!.tvAppearance!.elements.heading!.offsetX, 4.5);
    assert.deepEqual(deliveries, [hotel.id, hotel.id]);
    await inputValue(number, '64');
    db.updateProperty(hotel.id, { tvAppearance: { version: 1, elements: { heading: { fontSize: 70 } } } });
    await act(async () => { visual.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    await until(() => Boolean(visual.querySelector('[role="status"]')?.textContent?.includes('Не удалось подтвердить сохранение')));
    assert.equal(number.value, '64');
    assert.equal(db.getPropertyById(hotel.id)!.tvAppearance!.elements.heading!.fontSize, 70);
    assert.deepEqual(deliveries, [hotel.id, hotel.id]);

    const openImages = [...win.document.querySelectorAll('button')].find(button => button.textContent === 'Изображения отеля')!;
    await act(async () => { openImages.click(); });
    await until(() => Boolean(win.document.querySelector(`select[aria-label="Выбрать изображение"] option[value="${logo.id}"]`)));
    const picker = win.document.querySelector<HTMLSelectElement>('select[aria-label="Выбрать изображение"]')!;
    assert.equal(Boolean(picker.querySelector(`option[value="${foreignLogo.id}"]`)), false);
    await act(async () => { picker.value = logo.id; picker.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal(db.getPropertyById(hotel.id)!.logoUrl, undefined, 'choosing preview does not apply it');
    assert.equal(win.document.querySelector('[aria-label="Образец экрана"] [data-testid="tv-property-logo"]')!.getAttribute('src'), `/api/media/${logo.id}`);
    assert.equal((messages.at(-1) as { logoUrl: string }).logoUrl, `/api/media/${logo.id}`);
    assert.doesNotMatch(JSON.stringify(messages), /secret-wifi|secret-contact|Bearer/);
    const target = win.document.querySelector<HTMLSelectElement>('select[aria-label="Назначение изображения"]')!;
    await act(async () => { target.value = 'welcome'; target.dispatchEvent(new win.Event('change', { bubbles: true })); });
    await until(() => Boolean(win.document.querySelector(`select[aria-label="Выбрать изображение"] option[value="${background.id}"]`)));
    const bgPicker = win.document.querySelector<HTMLSelectElement>('select[aria-label="Выбрать изображение"]')!;
    await act(async () => { bgPicker.value = background.id; bgPicker.dispatchEvent(new win.Event('change', { bubbles: true })); });
    assert.equal((messages.at(-1) as { defaultWelcomeImage: string }).defaultWelcomeImage, `/api/media/${background.id}`);
    await act(async () => { target.value = 'ornament'; target.dispatchEvent(new win.Event('change', { bubbles: true })); });
    await until(() => Boolean(win.document.querySelector(`select[aria-label="Выбрать изображение"] option[value="${ornament.id}"]`)));
    const ornamentPicker = win.document.querySelector<HTMLSelectElement>('select[aria-label="Выбрать изображение"]')!;
    await act(async () => { ornamentPicker.value = ornament.id; ornamentPicker.dispatchEvent(new win.Event('change', { bubbles: true })); });
    const previewAppearance = (messages.at(-1) as { tvAppearance: { ornamentImageId: string; elements: { heading: { fontSize: number } } } }).tvAppearance;
    assert.equal(previewAppearance.ornamentImageId, ornament.id); assert.equal(previewAppearance.elements.heading.fontSize, 64);
    assert.notEqual(db.getPropertyById(hotel.id)!.defaultWelcomeImage, `/api/media/${background.id}`);
    assert.equal(db.getPropertyById(hotel.id)!.tvAppearance!.ornamentImageId, undefined);
    await act(async () => { target.value = 'logo'; target.dispatchEvent(new win.Event('change', { bubbles: true })); });
    await until(() => Boolean(win.document.querySelector(`select[aria-label="Выбрать изображение"] option[value="${logo.id}"]`)));
    assert.equal(win.document.querySelector<HTMLSelectElement>('select[aria-label="Выбрать изображение"]')!.value, logo.id, 'draft survives switching targets');
    assert.equal(db.getPropertyById(hotel.id)!.logoUrl, undefined);
    assert.deepEqual(deliveries, [hotel.id, hotel.id]);

    conn.prepare('UPDATE amenities SET id = ? WHERE property_id = ? AND sort_order = 0').run('historical-amenity', hotel.id);
    const legacyRows = conn.prepare('SELECT * FROM amenities WHERE property_id = ? ORDER BY sort_order').all(hotel.id);
    const reloaded = await nativeFetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${token}` } });
    const legacyView = await reloaded.json() as { amenities: unknown[]; incompatibleLists: string[] };
    assert.equal(reloaded.status, 200); assert.deepEqual(legacyView.amenities, []); assert.ok(legacyView.incompatibleLists.includes('amenities'));
    const rejected = await nativeFetch(`${base}/api/designer/view`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ patch: { amenities: [] }, expected: { amenities: [] } }) });
    assert.equal(rejected.status, 400); assert.deepEqual(conn.prepare('SELECT * FROM amenities WHERE property_id = ? ORDER BY sort_order').all(hotel.id), legacyRows);
    assert.deepEqual(deliveries, [hotel.id, hotel.id]);
    await act(async () => root.render(createElement(MemoryRouter, { key: 'legacy' }, createElement(DesignerTextWorkspace, { token }))));
    await until(() => Boolean(win.document.querySelector('[role="alert"]')?.textContent?.includes('удобства')));
    assert.doesNotMatch(win.document.body.textContent!, /historical-amenity|secret-wifi|secret-contact/);
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    win.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
