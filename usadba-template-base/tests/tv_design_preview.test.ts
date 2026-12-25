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
  assert.match(adminHtml, /Предпросмотр экранов ТВ/);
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

test('story preview uses real story view and unsaved sizes without guest data', () => {
  const appearance = { version: 1 as const, elements: { storyHeading: { fontSize: 50, offsetX: 3, offsetY: -2 }, storyText: { fontSize: 30, offsetX: -4, offsetY: 5 } } };
  const message = previewMessage(property, appearance, 'story');
  assert.equal(message.screen, 'story');
  assert.equal(makeDesignPayload({ ...message, screen: 'other' }), null);
  const payload = makeDesignPayload(message);
  assert.ok(payload);
  const story = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload, designPreviewScreen: 'story' })));
  assert.match(story, /data-testid="tv-hotel-story" aria-hidden="false"/);
  assert.match(story, /data-design-element="storyHeading" style="position:relative;left:3vw;top:-2vh;font-size:50px"/);
  assert.match(story, /data-design-element="storyText" style="position:relative;left:-4vw;top:5vh;font-size:30px"/);
  assert.match(story, /font-size:30px/);
  assert.match(story, /Приветствуем вас/);
  assert.doesNotMatch(story, /PRIVATE-WIFI-PASSWORD|PRIVATE-CONTACT/);
  const home = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload })));
  assert.match(home, /data-testid="tv-hotel-story" aria-hidden="true"/);
});

test('guide, detail and apps previews use demonstration content and unsaved sizes', () => {
  const appearance = { version: 1 as const, elements: { guideHeading: { fontSize: 31 }, guideTab: { fontSize: 18 }, guideCardTitle: { fontSize: 27 }, guideCardText: { fontSize: 21 }, guideDetailHeading: { fontSize: 48 }, guideDetailText: { fontSize: 29 }, guideAppsText: { fontSize: 22 } } };
  function render(screen: 'guide' | 'guide-detail' | 'apps') {
    const input = previewMessage({ ...property, guestGuide: [{ id: 'private', category: 'room', title: 'PRIVATE-GUIDE', description: 'PRIVATE-DATA' }] }, appearance, screen);
    assert.doesNotMatch(JSON.stringify(input), /PRIVATE-GUIDE|PRIVATE-DATA/);
    const payload = makeDesignPayload(input);
    assert.ok(payload);
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload, designPreviewScreen: screen })));
  }
  const guide = render('guide');
  assert.match(guide, /data-testid="guide-card-0"/);
  assert.match(guide, /Пример номера/);
  for (const size of [31, 18, 27, 21]) assert.match(guide, new RegExp(`font-size:${size}px`));
  const detail = render('guide-detail');
  assert.match(detail, /data-testid="guide-detail"/);
  assert.match(detail, /font-size:48px/);
  assert.match(detail, /font-size:29px/);
  const apps = render('apps');
  assert.match(apps, /Пример видео/);
  assert.match(apps, /font-size:22px/);
  for (const html of [guide, detail, apps]) assert.doesNotMatch(html, /PRIVATE-GUIDE|PRIVATE-DATA|PRIVATE-WIFI-PASSWORD/);
});

test('individual corner geometry inherits common values and hides only the chosen corner', () => {
  const appearance = { version: 1 as const, elements: { ornaments: { width: 10, x: 2, y: 3 } }, ornamentCorners: { 'top-right': { width: 15, x: 0 }, 'bottom-left': { visible: false } } };
  const input = previewMessage(property, appearance);
  const payload = makeDesignPayload(input);
  assert.ok(payload);
  assert.deepEqual(payload.property.tvAppearance, appearance);
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload })));
  assert.equal((html.match(/M6 86V6h80M6 53/g) || []).length, 3);
  assert.match(html, /left:2vw;top:3vh;width:10vh;height:10vh/);
  assert.match(html, /right:0vw;top:3vh;width:15vh;height:15vh/);
  assert.match(html, /right:2vw;bottom:3vh;width:10vh;height:10vh/);
  assert.doesNotMatch(html, /left:2vw;bottom:3vh;width:10vh;height:10vh/);
});

test('custom ornament preview uses only validated local media ID and respects corner visibility', () => {
  const appearance = { version: 1 as const, elements: {}, ornamentStyle: 'custom' as const, ornamentImageId: 'med-demo-ab12', ornamentCorners: { 'top-left': { visible: false } } };
  const payload = makeDesignPayload(previewMessage(property, appearance));
  assert.ok(payload);
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload })));
  assert.equal((html.match(/src="\/api\/media\/med-demo-ab12"/g) || []).length, 3);
  assert.doesNotMatch(html, /M6 86V6h80M6 53/);
  assert.equal(makeDesignPayload({ ...previewMessage(property, appearance), tvAppearance: { ...appearance, ornamentImageId: 'https://evil.test/x' } }), null);
});

test('guide positions are applied consistently to repeated items, detail and apps', () => {
  const a = { version: 1 as const, elements: { guideHeading: { offsetX: 1 }, guideTab: { offsetY: 2 }, guideCardTitle: { offsetX: 3 }, guideCardText: { offsetY: -4 }, guideDetailHeading: { offsetX: 5 }, guideDetailText: { offsetY: -6 }, guideAppsText: { offsetX: 7 } } };
  const render = (screen: 'guide' | 'guide-detail' | 'apps') => {
    const payload = makeDesignPayload(previewMessage(property, a, screen))!;
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload, designPreviewScreen: screen })));
  };
  const guide = render('guide');
  assert.match(guide, /data-design-element="guideHeading" style="position:relative;left:1vw;top:0vh"/);
  assert.equal((guide.match(/data-design-element="guideTab" style="position:relative;left:0vw;top:2vh"/g) || []).length, 8);
  assert.equal((guide.match(/data-design-element="guideCardTitle" style="position:relative;left:3vw;top:0vh"/g) || []).length, 4);
  assert.equal((guide.match(/data-design-element="guideCardText" style="position:relative;left:0vw;top:-4vh"/g) || []).length, 4);
  const detail = render('guide-detail');
  assert.match(detail, /data-design-element="guideDetailHeading" style="position:relative;left:5vw;top:0vh"/);
  assert.match(detail, /data-design-element="guideDetailText" style="position:relative;left:0vw;top:-6vh"/);
  const apps = render('apps');
  assert.equal((apps.match(/data-design-element="guideAppsText" style="position:relative;left:7vw;top:0vh"/g) || []).length, 2);
});

test('guide and app tile sizes apply to every sample without changing default sizing', () => {
  function render(screen: 'guide' | 'apps', appearance: import('../server/tvAppearance').TvAppearance | null) {
    const payload = makeDesignPayload(previewMessage(property, appearance, screen))!;
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TvDisplay, { designPreview: payload, designPreviewScreen: screen })));
  }
  const base = render('guide', null);
  assert.doesNotMatch(base, /data-design-element="guideCard" style=/);
  const appearance = { version: 1 as const, elements: { guideCard: { width: 80 }, guideAppTile: { width: 75, height: 70 } } };
  const guide = render('guide', appearance);
  assert.equal((guide.match(/data-design-element="guideCard" style="width:80%;height:100%;justify-self:start;align-self:start;min-width:0"/g) || []).length, 4);
  const apps = render('apps', appearance);
  assert.equal((apps.match(/data-design-element="guideAppTile" style="width:75%;height:70%;justify-self:start;align-self:start;min-width:0"/g) || []).length, 2);
});


test('guide panel dimensions apply independently and preserve default layout', async () => {
  const { HOME_SIZE_CONTROLS, setHomeSize, homeSize } = await import('../src/lib/tvAppearanceControls');
  const { validateTvAppearance } = await import('../server/tvAppearance');
  const width = HOME_SIZE_CONTROLS.find(c => c.id === 'guide-panel-width')!;
  const height = HOME_SIZE_CONTROLS.find(c => c.id === 'guide-panel-height')!;
  let value = setHomeSize(null, width, 85);
  value = setHomeSize(value, height, 75);
  assert.equal(validateTvAppearance(value), true);
  assert.equal(homeSize(value, 'guide-panel-width'), 85);
  assert.equal(homeSize(value, 'guide-panel-height'), 75);
  assert.throws(() => setHomeSize(value, width, 69));
  assert.throws(() => setHomeSize(value, height, 101));
  value = setHomeSize(value, width, null);
  assert.equal(homeSize(value, 'guide-panel-width'), undefined);
  assert.equal(homeSize(value, 'guide-panel-height'), 75);
  assert.equal(setHomeSize(value, height, null), null);
});
