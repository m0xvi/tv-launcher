import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { Property } from '../server/types';
import { makeDesignPayload, previewMessage } from '../src/lib/designPreview';
import { TvDisplay } from '../src/components/tv/TvDisplay';
import { AppearancePreview } from '../src/components/admin/AppearancePreview';

const property = { name: 'Отель', subtitle: 'Подзаголовок', locationLabel: 'Город', defaultWelcomeNote: 'Приветствуем вас', defaultWelcomeImage: '/backgrounds/usadba-manor.jpg', logoUrl: '', logoText: 'Отель', fontTheme: 'heritage', wifiPassword: 'PRIVATE-WIFI-PASSWORD', whatsappContact: 'PRIVATE-CONTACT' } as unknown as Property;

test('preview message omits private data and cannot accept unsafe asset URLs', () => {
  const input = previewMessage(property, { version: 1, elements: { heading: { fontSize: 53 } } });
  const text = JSON.stringify(input);
  assert.doesNotMatch(text, /PRIVATE-WIFI-PASSWORD|PRIVATE-CONTACT/);
  assert.equal(input.defaultWelcomeImage, '/backgrounds/usadba-manor.jpg');
  assert.equal(previewMessage({ ...property, logoUrl: 'https://external.invalid/x' }, null).logoUrl, '');
  assert.equal(makeDesignPayload({ ...input, tvAppearance: { version: 1, elements: {}, css: 'bad' } }), null);
  assert.equal(makeDesignPayload({ ...input, type: 'unrelated' }), null);
  const built = makeDesignPayload({ ...input, defaultWelcomeImage: 'https://external.invalid/x' });
  assert.equal(built?.property.defaultWelcomeImage, '');
  assert.equal(built?.effectiveWifi.ssid, 'Пример сети');
  assert.equal(built?.room.stay, null);
});

test('isolated preview reuses real TV component with unsaved sizes and sample data', () => {
  const payload = makeDesignPayload(previewMessage(property, { version: 1, elements: { heading: { fontSize: 53 } } }));
  assert.ok(payload);
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload })));
  assert.match(html, /font-size:53px/);
  assert.match(html, /Пример сети/);
  assert.doesNotMatch(html, /PRIVATE-WIFI-PASSWORD/);
  const adminHtml = renderToStaticMarkup(createElement(AppearancePreview, { property, value: null, onChange: () => {} }));
  assert.match(adminHtml, /Предпросмотр главного экрана/);
  assert.match(adminHtml, /\/admin\/design-preview/);
});

test('built-in corners render in isolated preview with geometry and can be hidden', () => {
  function render(appearance: import('../server/tvAppearance').TvAppearance | null) {
    const payload = makeDesignPayload(previewMessage(property, appearance));
    assert.ok(payload);
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload })));
  }
  const defaults = render(null);
  assert.equal((defaults.match(/M6 86V6h80M6 53/g) || []).length, 4);
  const edited = render({ version: 1, ornamentStyle: 'simple', elements: { ornaments: { width: 12, x: 0, y: 3 } } });
  assert.equal((edited.match(/M6 86V6h80M6 46/g) || []).length, 4);
  assert.match(edited, /left:0vw;top:3vh;width:12vh;height:12vh/);
  assert.match(edited, /right:0vw;bottom:3vh;width:12vh;height:12vh/);
  assert.doesNotMatch(render({ version: 1, ornamentStyle: 'none', elements: {} }), /data-testid="home-corners"/);
  assert.match(defaults, /data-testid="side-nav-/);
});
