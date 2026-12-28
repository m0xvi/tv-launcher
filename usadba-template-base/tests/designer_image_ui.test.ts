import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { DesignerImageEditor } from '../src/components/admin/DesignerImageEditor';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-image-ui-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-image-ui-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-image-ui-password';
const db = await import('../server/db'); const { issueUserToken } = await import('../server/auth');
const { createDesignerMediaRouter } = await import('../server/designerMediaRouter'); const { reencodeUploadedImage } = await import('../server/images');

test('designer image editor uploads publicly without applying, then applies selected asset only to its hotel', async () => {
  const a = db.addProperty({ name: 'A', type: 'hotel' }); const b = db.addProperty({ name: 'B', type: 'hotel' });
  db.updateProperty(a.id, { wifiPassword: 'secret-wifi', defaultWelcomeImage: 'https://legacy.invalid/?token=SECRET' });
  const manager = db.createUser({ email: 'image-ui@invalid.test', name: 'User', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const token = issueUserToken(manager); const conn = db.getDb();
  conn.exec('PRAGMA ignore_check_constraints = ON');
  try { conn.prepare("UPDATE users SET role = 'designer' WHERE id = ?").run(manager.id); } finally { conn.exec('PRAGMA ignore_check_constraints = OFF'); }
  const foreign = db.createMediaAsset({ propertyId: b.id, roomId: null, category: 'logo', filename: 'foreign.png', mimeType: 'image/png', sizeBytes: 1, isPrivate: false });
  const deliveries: string[] = []; const app = express(); app.use(express.json());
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
    for (let i = 0; i < 120; i++) { if (check()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); }
    throw new Error('UI timeout');
  };
  try {
    await act(async () => root.render(createElement(DesignerImageEditor, { token })));
    await until(() => Boolean(win.document.querySelector('input[type="file"]')));
    assert.match(win.document.body.textContent!, /доступны публично/);
    assert.doesNotMatch(win.document.body.textContent!, new RegExp(foreign.id));
    const bytes = await sharp({ create: { width: 3, height: 3, channels: 3, background: '#abcdef' } }).png().toBuffer();
    const file = new File([Uint8Array.from(bytes)], 'hotel.png', { type: 'image/png' });
    const fileInput = win.document.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    await act(async () => fileInput.dispatchEvent(new win.Event('change', { bubbles: true })));
    await until(() => Boolean(win.document.querySelector('[role="status"]')?.textContent?.includes('Файл загружен публично')));
    assert.equal(db.getPropertyById(a.id)!.logoUrl, undefined, 'upload does not change the display');
    const select = win.document.querySelector<HTMLSelectElement>('select[aria-label="Выбрать изображение"]')!;
    assert.match(select.value, /^med-/); const selectedId = select.value;
    assert.equal(win.document.querySelector('img')!.getAttribute('src'), `/api/media/${selectedId}`);
    await act(async () => win.document.querySelector('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })));
    await until(() => Boolean(win.document.querySelector('[role="status"]')?.textContent?.includes('Изображение сохранено')));
    assert.equal(db.getPropertyById(a.id)!.logoUrl, `/api/media/${selectedId}`);
    assert.equal(db.getPropertyById(a.id)!.wifiPassword, 'secret-wifi'); assert.equal(db.getPropertyById(b.id)!.logoUrl, undefined);
    assert.deepEqual(deliveries, [a.id]);
    assert.ok(requests.every(request => !request.url.includes(token)));
    const target = win.document.querySelector<HTMLSelectElement>('select[aria-label="Назначение изображения"]')!;
    await act(async () => { target.value = 'welcome'; target.dispatchEvent(new win.Event('change', { bubbles: true })); });
    await until(() => Boolean(win.document.querySelector('[role="alert"]')?.textContent?.includes('проверки администратора')));
    assert.doesNotMatch(win.document.body.textContent!, /secret-wifi|SECRET/);
    assert.equal(win.document.querySelector('fieldset')!.disabled, true);
    assert.equal(db.getPropertyById(a.id)!.defaultWelcomeImage, 'https://legacy.invalid/?token=SECRET');
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    win.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
