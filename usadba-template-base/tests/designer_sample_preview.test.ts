import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement, act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { JSDOM } from 'jsdom';
import type { DesignerPreviewView } from '../src/lib/designerSamplePreview';
import { designerSampleMessage, makeDesignerSample } from '../src/lib/designerSamplePreview';
import { DesignerSamplePreview } from '../src/components/admin/DesignerSamplePreview';

const view: DesignerPreviewView = {
  id: 'hotel-a', name: 'Отель', subtitle: 'Добро пожаловать', locationLabel: 'Город', logoText: 'Отель',
  accentColor: '#112233', fontTheme: 'heritage', tvAppearance: null, defaultWelcomeNote: 'Здравствуйте', farewellMessage: '',
  checkoutChecklist: [], amenities: [], houseRules: [], guestGuide: [], customGuide: [], showWeather: true, showAmenities: true, showHouseRules: true,
};
const draft = { version: 1 as const, elements: { heading: { fontSize: 53 } }, ornamentStyle: 'custom' as const, ornamentImageId: 'med-secret-abcd', customFonts: { body: 'font-0123456789abcdef0123456789abcdef' } };

test('sample preview uses restricted view, no real credentials and no custom resource identifiers', () => {
  const extended = { ...view, wifiPassword: 'PRIVATE-WIFI', wifiSsid: 'PRIVATE-SSID', logoUrl: 'https://invalid.test/private', guest: { name: 'PRIVATE-GUEST' } };
  const before = JSON.stringify(draft);
  const message = designerSampleMessage(extended, draft, 'home')!;
  assert.equal(JSON.stringify(draft), before);
  assert.doesNotMatch(JSON.stringify(message), /PRIVATE-|invalid\.test|med-secret|font-012345/);
  assert.equal(message.defaultWelcomeImage, '/backgrounds/welcome-suite.svg');
  assert.deepEqual(message.tvAppearance, { version: 1, elements: { heading: { fontSize: 53 } }, ornamentStyle: 'custom' });
  const payload = makeDesignerSample(extended, draft, 'home')!;
  assert.equal(payload.room.stay, null);
  assert.equal(payload.effectiveWifi.ssid, 'Пример сети');
  assert.equal(payload.effectiveWifi.password, 'Пример пароля');
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(DesignerSamplePreview, { view: extended, draft, screen: 'home' })));
  assert.match(html, /font-size:53px/);
  assert.match(html, /Пример сети/);
  assert.doesNotMatch(html, /PRIVATE-|invalid\.test|med-secret|font-012345/);
  assert.equal(makeDesignerSample(view, { version: 1, elements: {}, css: 'bad' } as never, 'home'), null);
  assert.equal(makeDesignerSample(view, null, 'invalid' as 'home'), null);
});

test('mounted sample does not fetch room data, save, subscribe, or invoke device bridge', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  let fetches = 0; let bridgeCalls = 0;
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true }, document: { value: win.document, configurable: true },
    navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true },
    fetch: { value: () => { fetches++; throw new Error('unexpected fetch'); }, configurable: true },
  });
  Object.defineProperty(win, 'AndroidBridge', { configurable: true, value: new Proxy({}, { get: () => () => { bridgeCalls++; } }) });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(win.document.getElementById('root')!);
  try {
    for (const screen of ['home', 'story', 'guide', 'guide-detail', 'apps'] as const) {
      await act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerSamplePreview, { view, draft, screen }))));
      assert.equal(win.document.body.textContent?.includes('PRIVATE-WIFI'), false);
    }
    assert.equal(fetches, 0);
    assert.equal(bridgeCalls, 0);
    assert.equal(win.localStorage.length, 0);
    assert.equal(win.sessionStorage.length, 0);
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    win.close();
  }
});

test('sample uses only explicitly provided local image IDs without modifying the draft', () => {
  const before = JSON.stringify(draft);
  const images = { logo: 'med-logo-abcd', welcome: 'med-hero-ab12', ornament: 'med-swirl-cdef' };
  const message = designerSampleMessage(view, draft, 'home', images)!;
  assert.equal(message.logoUrl, '/api/media/med-logo-abcd');
  assert.equal(message.defaultWelcomeImage, '/api/media/med-hero-ab12');
  assert.equal(message.tvAppearance!.ornamentImageId, 'med-swirl-cdef');
  assert.equal(message.tvAppearance!.customFonts, undefined);
  assert.equal(JSON.stringify(draft), before);
  const output = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(DesignerSamplePreview, { view, draft, screen: 'home', images })));
  assert.match(output, /src="\/api\/media\/med-logo-abcd"/);
  assert.match(output, /\/api\/media\/med-hero-ab12/);
  assert.match(output, /src="\/api\/media\/med-swirl-cdef"/);
  assert.doesNotMatch(output, /med-secret|font-012345/);
  const bad = designerSampleMessage(view, null, 'home', { logo: '../../api/media/secret', welcome: 'https://invalid.test/pixel', ornament: 'med-other-aa?secret=1' })!;
  assert.equal(bad.logoUrl, ''); assert.equal(bad.defaultWelcomeImage, '/backgrounds/welcome-suite.svg'); assert.equal(bad.tvAppearance, null);
});
