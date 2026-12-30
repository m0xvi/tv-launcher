import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import { createServer as createViteServer } from 'vite';
import react from '@vitejs/plugin-react';

const binary = process.env.DESIGNER_TEST_CHROMIUM_PATH;
test('scene candidate selects, edits, drags, hides and deletes a local element', { skip: binary ? false : 'Set DESIGNER_TEST_CHROMIUM_PATH', timeout: 60000 }, async () => {
  assert.ok(binary && path.isAbsolute(binary));
  const app = express();
  app.get('/', (_, res) => res.type('html').send('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/browser/designer_scene_entry.tsx"></script></body></html>'));
  const vite = await createViteServer({ configFile: false, root: process.cwd(), plugins: [react()], server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'silent' });
  app.use(vite.middlewares); const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  const browser = await chromium.launch({ executablePath: binary, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-zygote', '--single-process'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const node = page.getByRole('button', { name: 'Выбрать Тестовый отель' }); await node.click();
    await page.getByLabel('Содержимое элемента').fill('Новый заголовок');
    const target = page.getByRole('button', { name: 'Выбрать Новый заголовок' });
    const before = await target.boundingBox(); assert.ok(before);
    await page.mouse.move(before.x + 15, before.y + 15); await page.mouse.down(); await page.mouse.move(before.x + 80, before.y + 60, { steps: 5 }); await page.mouse.up();
    const scene = JSON.parse((await page.getByTestId('scene-data').textContent())!);
    assert.ok(scene.elements[0].x > 10 && scene.elements[0].y > 10);
    await page.getByLabel('Шрифт элемента').selectOption('font-0123456789abcdef0123456789abcdef');
    await page.getByLabel('Показывать элемент').uncheck();
    assert.equal(await target.count(), 0);
    await page.getByLabel('Показывать элемент').check();
    assert.equal(await page.getByRole('button', { name: 'Выбрать Новый заголовок' }).count(), 1);
    page.once('dialog', dialog => void dialog.accept()); await page.getByRole('button', { name: 'Удалить элемент' }).click();
    assert.equal(JSON.parse((await page.getByTestId('scene-data').textContent())!).elements.length, 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); }
});
