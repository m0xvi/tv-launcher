import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { createServer as createViteServer } from 'vite';
import react from '@vitejs/plugin-react';

const browserPath = process.env.DESIGNER_TEST_CHROMIUM_PATH;

test('real headless browser: synthetic designer session, edits, image and logout', { skip: browserPath ? false : 'Set DESIGNER_TEST_CHROMIUM_PATH to a local Chromium executable', timeout: 90_000 }, async () => {
  assert.ok(browserPath && path.isAbsolute(browserPath), 'A local absolute Chromium path is required');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-browser-synthetic-'));
  // Never use an inherited or live DB path, credentials or upload directory.
  process.env.DB_PATH = path.join(tmp, 'fixture.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
  process.env.JWT_SECRET = 'synthetic-browser-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-browser-bootstrap-password';
  const db = await import('../../server/db');
  const { createDesignerAccount } = await import('../../server/designerAccounts');
  const { createGenerationLabRouter } = await import('../../experiments/designer-generation-router');
  let vite: Awaited<ReturnType<typeof createViteServer>> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let server: ReturnType<express.Express['listen']> | undefined;
  let worker: import('node:http').Server | undefined;
  const nativeFetch = globalThis.fetch;
  try {
    const hotel = db.addProperty({ name: 'Тестовая усадьба', type: 'hotel' });
    const foreign = db.addProperty({ name: 'Чужой тестовый отель', type: 'hotel' });
    db.updateProperty(hotel.id, { wifiPassword: 'SYNTHETIC-PRIVATE-WIFI' });
    const manager = db.createUser({ email: 'manager@invalid.test', name: 'Менеджер', password: 'synthetic-manager-password', role: 'manager', propertyId: hotel.id });
    const conn = db.getDb(); conn.exec('BEGIN IMMEDIATE');
    try {
      for (const file of ['designer-role-schema-candidate.sql', 'designer-session-schema-candidate.sql', 'designer-session-generation-candidate.sql']) conn.exec(fs.readFileSync(path.resolve('experiments', file), 'utf8'));
      conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')"); conn.exec('COMMIT');
    } catch (error) { conn.exec('ROLLBACK'); throw error; }
    const { createDesignerFontNamesSchema } = await import('../../server/designerFontNames');
    createDesignerFontNamesSchema(conn);
    const designer = createDesignerAccount(manager.id, hotel.id, { email: 'designer@invalid.test', name: 'Дизайнер', password: 'synthetic-designer-password' });
    if (process.env.OTS_SANITIZE_PATH) {
      process.env.FONT_UPLOADS_ENABLED = '1'; process.env.FONT_WORKER_TOKEN = 'a'.repeat(64);
      const { createFontWorker } = await import('../../server/fontSanitizer/worker');
      const { createFontSanitizer } = await import('../../server/fontSanitizer/sanitize');
      worker = createFontWorker(process.env.FONT_WORKER_TOKEN, createFontSanitizer({ executable: process.env.OTS_SANITIZE_PATH }));
      worker.listen(0, '127.0.0.1'); await new Promise<void>(resolve => worker!.once('listening', resolve));
      const workerUrl = `http://127.0.0.1:${(worker.address() as AddressInfo).port}/sanitize`;
      globalThis.fetch = (input, init) => String(input) === 'http://font-worker:9081/sanitize' ? nativeFetch(workerUrl, init) : nativeFetch(input, init);
    }
    const app = express();
    app.use('/api/designer', createGenerationLabRouter({ readCurrent: () => 'gen_11111111111111111111111111111111' }, async () => {}));
    // Test-only public media adapter, limited to synthetic fixture files. This is
    // not the production media router and does not test its access policy.
    app.get('/api/media/:id', (req, res) => {
      const asset = db.getMediaAssetById(req.params.id);
      if (!asset || asset.propertyId !== hotel.id || asset.isPrivate || asset.roomId || asset.deletedAt || path.basename(asset.filename) !== asset.filename) { res.sendStatus(404); return; }
      res.type(asset.mimeType).sendFile(path.join(process.env.UPLOADS_DIR!, asset.filename));
    });
    const testPage = (entry: string) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/browser/${entry}"></script></body></html>`;
    app.get('/synthetic-designer', (_, res) => res.type('html').send(testPage('designer_browser_entry.tsx')));
    app.get('/admin/design-preview', (_, res) => res.type('html').send(testPage('designer_browser_preview_entry.tsx')));
    vite = await createViteServer({ configFile: false, root: process.cwd(), plugins: [react()], server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'silent' });
    app.use(vite.middlewares);
    server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server!.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-zygote', '--single-process', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run'] });
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU', serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== base && url.protocol !== 'data:' && url.protocol !== 'blob:') return route.abort();
      return route.continue();
    });
    const page = await context.newPage(); const pageErrors: string[] = []; const requests: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message)); page.on('request', request => requests.push(request.url()));
    await page.goto(`${base}/synthetic-designer`, { waitUntil: 'domcontentloaded' });
    if (process.env.DESIGNER_TEST_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DESIGNER_TEST_SCREENSHOTS, 'designer-login.png'), fullPage: true });
    await page.getByLabel('Адрес электронной почты').fill(designer.email);
    await page.getByLabel('Пароль').fill('wrong-password'); await page.getByRole('button', { name: 'Войти в кабинет' }).click();
    await page.getByText('Не удалось подтвердить вход.', { exact: false }).waitFor();
    assert.equal(await page.getByLabel('Пароль').inputValue(), '');
    await page.getByLabel('Пароль').fill('synthetic-designer-password'); await page.getByRole('button', { name: 'Войти в кабинет' }).click();
    await page.getByLabel('Название отеля').waitFor();
    assert.equal(await page.getByLabel('Название отеля').inputValue(), 'Тестовая усадьба');
    assert.ok(await page.getByLabel('Название отеля').isVisible(), 'login opens a visible editable workspace');
    assert.doesNotMatch(await page.locator('body').innerText(), /SYNTHETIC-PRIVATE-WIFI|Чужой тестовый отель/);
    assert.deepEqual(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })), { local: 0, session: 0 });
    assert.deepEqual(await context.cookies(), []);
    if (process.env.DESIGNER_TEST_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.DESIGNER_TEST_SCREENSHOTS, 'designer-workspace.png'), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(process.env.DESIGNER_TEST_SCREENSHOTS, 'designer-mobile.png'), fullPage: true });
      await page.setViewportSize({ width: 1366, height: 768 });
    }
    assert.equal(await page.locator('.designer-panel[hidden]').count(), 4);
    await page.getByLabel('Название отеля').fill('Несохранённый черновик');
    await page.getByRole('button', { name: 'Оформление', exact: true }).click();
    await page.frameLocator('iframe[title="Образец оформления ТВ"]').getByText('Тестовая усадьба', { exact: false }).first().waitFor();
    if (process.env.DESIGNER_TEST_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DESIGNER_TEST_SCREENSHOTS, 'designer-appearance.png'), fullPage: true });
    await page.getByRole('button', { name: 'Увеличить образец оформления' }).click();
    assert.match(await page.getByLabel('Масштаб образца оформления').innerText(), /125%/);
    await page.getByRole('button', { name: 'По размеру' }).click();
    await page.getByLabel('Размер приветственного заголовка, число').fill('56');
    await page.frameLocator('iframe[title="Образец оформления ТВ"]').locator('[data-design-element="heading"][style*="56px"]').waitFor();
    const heading = page.frameLocator('iframe[title="Образец оформления ТВ"]').locator('[data-design-element="heading"]').first();
    await heading.scrollIntoViewIfNeeded(); const box = await heading.boundingBox(); assert.ok(box);
    await page.mouse.move(box.x + Math.min(30, box.width / 2), box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + Math.min(30, box.width / 2) + 30, box.y + box.height / 2 + 12, { steps: 4 }); await page.mouse.up();
    await page.waitForFunction(() => Number((document.querySelector<HTMLInputElement>('input[aria-label="Горизонтальный сдвиг"]'))?.value) > 0);
    assert.equal(db.getPropertyById(hotel.id)!.tvAppearance, null, 'appearance draft remains local');
    await page.getByRole('button', { name: 'Тексты', exact: true }).click();
    assert.equal(await page.getByLabel('Название отеля').inputValue(), 'Несохранённый черновик', 'switching sections preserves the text draft');
    await page.getByLabel('Название отеля').fill('Изменённая усадьба');
    await page.getByLabel('Образец экрана').getByText('Изменённая усадьба', { exact: false }).first().waitFor();
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Тестовая усадьба', 'draft preview must not save');
    await page.getByRole('button', { name: 'Сохранить тексты' }).click();
    await page.getByText('Изменения сохранены; обновление запрошено.', { exact: false }).waitFor();
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Изменённая усадьба');
    assert.equal(db.getPropertyById(foreign.id)!.name, 'Чужой тестовый отель');
    assert.equal(db.getPropertyById(hotel.id)!.wifiPassword, 'SYNTHETIC-PRIVATE-WIFI');
    await page.getByRole('button', { name: 'Оформление', exact: true }).click();
    await page.frameLocator('iframe[title="Образец оформления ТВ"]').getByText('Изменённая усадьба', { exact: false }).first().waitFor();
    assert.equal(await page.getByLabel('Размер приветственного заголовка, число').inputValue(), '56', 'saving text preserves the appearance draft');
    assert.equal(db.getPropertyById(hotel.id)!.tvAppearance, null, 'appearance preview does not write before save');
    await page.getByRole('button', { name: 'Сохранить оформление' }).click();
    await page.getByText('Оформление сохранено; обновление запрошено.', { exact: false }).waitFor();
    assert.equal(db.getPropertyById(hotel.id)!.tvAppearance?.elements.heading?.fontSize, 56);
    assert.ok((db.getPropertyById(hotel.id)!.tvAppearance?.elements.heading?.offsetX ?? 0) > 0);
    await page.getByRole('button', { name: 'Карточки и разделы гида', exact: true }).click();
    await page.getByRole('button', { name: 'Добавить карточку', exact: true }).click();
    const guideTitle = page.getByLabel(/Название карточки \d+/).last();
    await guideTitle.fill('Черновик карточки');
    if (process.env.DESIGNER_TEST_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DESIGNER_TEST_SCREENSHOTS, 'designer-guide.png'), fullPage: true });
    await page.getByRole('button', { name: 'Тексты', exact: true }).click();
    await page.getByRole('button', { name: 'Карточки и разделы гида', exact: true }).click();
    assert.equal(await page.getByLabel(/Название карточки \d+/).last().inputValue(), 'Черновик карточки', 'switching sections preserves the guide draft');
    if (process.env.OTS_SANITIZE_PATH) {
      await page.getByRole('button', { name: 'Шрифты', exact: true }).click();
      await page.getByLabel('Выберите файл').setInputFiles({ name: 'inter.woff2', mimeType: 'font/woff2', buffer: fs.readFileSync('node_modules/@fontsource/inter/files/inter-cyrillic-400-normal.woff2') });
      await page.getByText('Шрифт загружен.', { exact: false }).waitFor();
      const created = conn.prepare('SELECT id FROM tv_fonts WHERE property_id=?').get(hotel.id) as { id: string };
      assert.equal((conn.prepare('SELECT display_name FROM designer_font_names WHERE font_id=?').get(created.id) as {display_name: string}).display_name, 'inter');
      await page.getByRole('button', { name: 'Переименовать' }).click();
      await page.getByLabel('Название шрифта 1').fill('Гостиничный шрифт');
      await page.getByRole('button', { name: 'Сохранить название' }).click();
      await page.getByText('Название шрифта сохранено.').waitFor();
      assert.equal((conn.prepare('SELECT display_name FROM designer_font_names WHERE font_id=?').get(created.id) as {display_name: string}).display_name, 'Гостиничный шрифт');
      await page.getByRole('button', { name: 'Увеличить образец шрифтов' }).click();
      assert.equal(await page.getByLabel('Масштаб образца шрифтов').innerText(), '−\n125%\n+\nПо размеру');
      await page.getByRole('button', { name: 'По размеру' }).click();
      await page.getByLabel('Основной текст').selectOption(created.id);
      await page.waitForFunction(id => document.querySelector<HTMLIFrameElement>('iframe[title="Образец шрифтов ТВ"]')?.contentDocument?.querySelector<HTMLElement>('.usadba-tv')?.style.fontFamily.includes(`HotelFont-${id}`), created.id);
      await page.locator('.designer-control-group').filter({ has: page.getByLabel('Основной текст') }).getByRole('button', { name: 'Применить' }).click();
      await page.getByText('Шрифт сохранён, обновление ТВ запрошено', { exact: false }).waitFor();
      assert.equal(db.getPropertyById(hotel.id)!.tvAppearance?.customFonts?.body, created.id);
      if (process.env.DESIGNER_TEST_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DESIGNER_TEST_SCREENSHOTS, 'designer-fonts.png'), fullPage: true });
    } else if (process.env.DESIGNER_TEST_FONT_PATH) {
      const fontId = 'font-0123456789abcdef0123456789abcdef';
      conn.prepare('INSERT INTO tv_fonts VALUES (?, ?, ?, ?, ?)').run(fontId, hotel.id, 'font/ttf', fs.readFileSync(process.env.DESIGNER_TEST_FONT_PATH), 'now');
      await page.getByRole('button', { name: 'Шрифты', exact: true }).click();
      await page.getByLabel('Основной текст').selectOption(fontId);
      await page.waitForFunction(() => {
        const doc = document.querySelector<HTMLIFrameElement>('iframe[title="Образец шрифтов ТВ"]')?.contentDocument;
        return doc?.querySelector<HTMLElement>('.usadba-tv')?.style.fontFamily.includes('HotelFont-font-0123456789abcdef0123456789abcdef');
      });
      assert.equal(db.getPropertyById(hotel.id)!.tvAppearance?.customFonts?.body, undefined);
      await page.locator('.designer-control-group').filter({ has: page.getByLabel('Основной текст') }).getByRole('button', { name: 'Применить' }).click();
      await page.getByText('Шрифт сохранён, обновление ТВ запрошено', { exact: false }).waitFor();
      assert.equal(db.getPropertyById(hotel.id)!.tvAppearance?.customFonts?.body, fontId);
    }
    await page.getByRole('button', { name: 'Изображения отеля' }).click();
    if (process.env.DESIGNER_TEST_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DESIGNER_TEST_SCREENSHOTS, 'designer-images.png'), fullPage: true });
    await page.getByLabel('Загрузить публичное изображение').waitFor();
    const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#aabbcc' } }).png().toBuffer();
    await page.getByLabel('Загрузить публичное изображение').setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: png });
    await page.getByText('Файл загружен публично.', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Применить изображение' }).click();
    await page.getByText('Изображение сохранено; обновление запрошено.', { exact: false }).waitFor();
    assert.match(db.getPropertyById(hotel.id)!.logoUrl ?? '', /^\/api\/media\/med-/);
    await page.locator('img[alt="Выбранное изображение отеля"]').waitFor();
    await page.waitForFunction(() => { const image = document.querySelector<HTMLImageElement>('img[alt="Выбранное изображение отеля"]'); return Boolean(image?.complete && image.naturalWidth === 16); });
    await page.route('**/api/designer/logout', route => route.abort('failed'));
    await page.getByRole('button', { name: 'Выйти', exact: true }).click();
    await page.getByRole('button', { name: 'Подтвердить выход' }).click();
    await page.getByText('отзыв сессии на сервере не подтверждён', { exact: false }).waitFor();
    assert.equal(await page.getByLabel('Название отеля').count(), 0);
    assert.equal(Number((conn.prepare('SELECT count(*) AS n FROM designer_lab_sessions WHERE user_id=?').get(designer.id) as { n: number }).n), 1);
    await page.unroute('**/api/designer/logout'); await page.getByRole('button', { name: 'Повторить выход' }).click();
    await page.getByLabel('Пароль').waitFor();
    assert.equal(Number((conn.prepare('SELECT count(*) AS n FROM designer_lab_sessions WHERE user_id=?').get(designer.id) as { n: number }).n), 0);
    await page.getByLabel('Пароль').fill('synthetic-designer-password'); await page.getByRole('button', { name: 'Войти в кабинет' }).click();
    await page.getByLabel('Название отеля').waitFor();
    conn.prepare('DELETE FROM designer_lab_sessions WHERE user_id=?').run(designer.id);
    await page.getByLabel('Название отеля').fill('Не должно сохраниться');
    await page.getByRole('button', { name: 'Сохранить тексты' }).click();
    await page.getByText('Доступ больше не подтверждён', { exact: false }).waitFor();
    assert.equal(await page.getByLabel('Название отеля').count(), 0);
    assert.equal(db.getPropertyById(hotel.id)!.name, 'Изменённая усадьба');
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    assert.ok(requests.every(url => !url.includes('dls_') && !url.includes('synthetic-designer-password')));
    assert.deepEqual(pageErrors, []);
    await context.close();
  } finally {
    globalThis.fetch = nativeFetch; delete process.env.FONT_UPLOADS_ENABLED; delete process.env.FONT_WORKER_TOKEN;
    if (worker) { worker.closeAllConnections(); await new Promise<void>(resolve => worker!.close(() => resolve())); }
    await browser?.close();
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
    await vite?.close(); db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
