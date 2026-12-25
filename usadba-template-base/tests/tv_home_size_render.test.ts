import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addProperty, resetDbConnection } from '../server/db';
import { TvDisplay } from '../src/components/tv/TvDisplay';

test('offline-cached home renders saved dimensions and falls back when absent', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-appearance-render-'));
  process.env.DB_PATH = path.join(tmp, 'db.sqlite');
  process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-test-password-not-used-by-hotel';
  const originalStorage = globalThis.localStorage;
  try {
    const property = addProperty({ name: 'Hotel', type: 'hotel', wifiSsid: 'Guest WiFi' });
    const payload = { property, room: { id: 'test', stay: null }, resolvedMode: 'vacant', modeTimeline: [], weather: { status: 'unavailable', currentTemp: null }, effectiveWifi: { ssid: 'Guest WiFi', password: '', security: 'nopass' }, conciergePath: null, checkoutDeadline: null };
    const cache = new Map<string, string>();
    globalThis.localStorage = { getItem: (k: string) => cache.get(k) ?? null, setItem: (k: string, v: string) => { cache.set(k, v); }, removeItem: (k: string) => { cache.delete(k); }, clear: () => cache.clear(), key: () => null, get length() { return cache.size; } };
    const render = () => {
      cache.set('smart_hotel_tv_cache_v2_test', JSON.stringify({ savedAt: Date.now(), payload }));
      return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/tv/test'] }, createElement(Routes, null, createElement(Route, { path: '/tv/:roomId', element: createElement(TvDisplay) }))));
    };
    const defaults = render();
    assert.doesNotMatch(defaults, /font-size:55px/);
    property.tvAppearance = { version: 1, elements: { heading: { fontSize: 55, offsetX: -3, offsetY: 5 }, text: { fontSize: 28 }, clock: { fontSize: 38 }, buttons: { height: 7, width: 6 }, wifi: { width: 80 }, sidebar: { offsetX: 2, offsetY: -1 }, ornaments: { width: 10, x: 2, y: 3 } }, ornamentStyle: 'simple', fonts: { body: 'system', display: 'inter' } };
    const changed = render();
    assert.match(changed, /position:relative;left:-3vw;top:5vh;font-size:55px/);
    assert.match(changed, /margin-left:2vw;margin-top:-1vh/);
    assert.match(changed, /font-size:28px/);
    assert.match(changed, /font-size:38px/);
    assert.match(changed, /height:7vh;width:6vw/);
    assert.match(changed, /width:80%/);
    assert.match(changed, /Guest WiFi/);
    assert.match(changed, /data-font-display="inter"/);
    assert.match(changed, /font-family:system-ui, sans-serif/);
    assert.equal((changed.match(/M6 86V6h80M6 46/g) || []).length, 4);
    assert.match(changed, /left:2vw;top:3vh;width:10vh;height:10vh/);
  } finally {
    globalThis.localStorage = originalStorage;
    resetDbConnection();
    fs.rmSync(tmp, { recursive: true, force: true });
    delete process.env.DB_PATH;
    delete process.env.DEFAULT_ADMIN_PASSWORD;
  }
});

test('guide renders saved heading, tab and card sizes', async () => {
  const { GuestGuideModal } = await import('../src/components/tv/GuestGuideModal');
  const property = {
    name: 'Hotel', defaultWelcomeImage: '',
    guestGuide: [{ id: 'a', category: 'dining', title: 'Ресторан', description: 'Меню' }], customGuide: [],
    tvAppearance: { version: 1, elements: { guideHeading: { fontSize: 31 }, guideTab: { fontSize: 18 }, guideCardTitle: { fontSize: 27 }, guideCardText: { fontSize: 21 } } },
  } as unknown as import('../server/types').Property;
  const html = renderToStaticMarkup(createElement(GuestGuideModal, { open: true, onClose: () => {}, property, roomId: 'test', effectiveWifi: { ssid: '', password: '', security: 'nopass', hidden: false } }));
  assert.match(html, /font-size:31px/);
  assert.match(html, /font-size:18px/);
  assert.match(html, /font-size:27px/);
  assert.match(html, /font-size:21px/);
  assert.match(html, /Ресторан/);
});
