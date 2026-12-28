import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import { HomeSizeEditor } from '../src/components/admin/HomeSizeEditor';
import { HOME_SIZE_CONTROLS, ORNAMENT_CONTROLS, homeSize, setHomeSize, setOrnamentStyle, setOrnamentCorner, setOrnamentImage } from '../src/lib/tvAppearanceControls';
import { validateTvAppearance } from '../server/tvAppearance';

test('home size editor exposes precise values, sliders and a separate reset for each size', () => {
  const html = renderToStaticMarkup(createElement(HomeSizeEditor, { property: {} as import('../server/types').Property, value: null, onChange: () => {} }));
  for (const control of [...HOME_SIZE_CONTROLS, ...ORNAMENT_CONTROLS]) assert.match(html, new RegExp(control.label));
  assert.equal((html.match(/type="range"/g) || []).length, HOME_SIZE_CONTROLS.length + ORNAMENT_CONTROLS.length * 2);
  assert.equal((html.match(/type="number"/g) || []).length, HOME_SIZE_CONTROLS.length + ORNAMENT_CONTROLS.length * 2 + 2);
  assert.equal((html.match(/>Сброс<\/button>/g) || []).length, HOME_SIZE_CONTROLS.length + ORNAMENT_CONTROLS.length);
  assert.match(html, /Сдержанный/);
});

test('editor keeps the preview in a bounded sticky panel with a narrow-screen layout', () => {
  const html = renderToStaticMarkup(createElement(HomeSizeEditor, { property: {} as import('../server/types').Property, value: null, onChange: () => {} }));
  assert.match(html, /data-testid="sticky-appearance-preview"/);
  assert.match(html, /class="tv-editor-layout"/);
  assert.match(html, /class="tv-editor-controls space-y-4"/);
  const css = fs.readFileSync('src/index.css', 'utf8');
  assert.match(css, /\.tv-editor-preview\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;[^}]*max-height:[^}]*overflow-y:\s*auto/s);
  assert.match(css, /@media\s*\(max-width:\s*900px\)[\s\S]*?\.tv-editor-preview\s*\{[^}]*max-height:\s*45vh/s);
  assert.match(css, /\.tv-editor-canvas\s*\{[^}]*max-width:/s);
  assert.match(css, /\.tv-editor-preview-screen\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0/s);
  assert.match(html, /class="tv-editor-preview-screen space-y-2"/);
});

test('size edits and individual reset preserve unrelated settings', () => {
  const heading = HOME_SIZE_CONTROLS[0];
  const wifi = HOME_SIZE_CONTROLS[5];
  let value = setHomeSize({ version: 1, elements: {}, ornamentStyle: 'simple' }, heading, 55);
  value = setHomeSize(value, wifi, 75);
  assert.equal(validateTvAppearance(value), true);
  assert.equal(homeSize(value, 'heading-size'), 55);
  assert.equal(homeSize(value, 'wifi-width'), 75);
  value = setHomeSize(value, heading, null);
  assert.equal(homeSize(value, 'heading-size'), undefined);
  assert.equal(homeSize(value, 'wifi-width'), 75);
  assert.equal(value?.ornamentStyle, 'simple');
  assert.throws(() => setHomeSize(value, heading, Infinity));
  assert.throws(() => setHomeSize(value, heading, 999));
  assert.equal(homeSize({ version: 1, elements: { heading: { fontSize: 144 } } }, 'heading-size'), undefined);
  assert.equal(setHomeSize(setHomeSize(null, heading, 55), heading, null), null);
});

test('TV views use each bounded value without changing home transition or sidebar actions', () => {
  const src = fs.readFileSync('src/components/tv/TvDisplay.tsx', 'utf8');
  const guide = fs.readFileSync('src/components/tv/GuestGuideModal.tsx', 'utf8');
  for (const control of HOME_SIZE_CONTROLS) assert.ok((src + guide).includes(`homeSize(property.tvAppearance, '${control.id}')`));
  assert.match(src, /data-testid="tv-hotel-story"/);
  assert.match(src, /data-testid=\{`side-nav-\$\{item.id\}`\}/);
});

test('ornament controls preserve unrelated settings and reset individually', () => {
  const base = { version: 1 as const, elements: { heading: { fontSize: 55 } } };
  let value = setOrnamentStyle(base, 'simple');
  value = setHomeSize(value, ORNAMENT_CONTROLS[0], 12);
  value = setHomeSize(value, ORNAMENT_CONTROLS[1], 0);
  value = setHomeSize(value, ORNAMENT_CONTROLS[2], 4);
  assert.equal(validateTvAppearance(value), true);
  assert.equal(homeSize(value, 'ornament-size'), 12);
  assert.equal(homeSize(value, 'ornament-inset-x'), 0);
  value = setHomeSize(value, ORNAMENT_CONTROLS[0], null);
  assert.equal(value?.elements.heading?.fontSize, 55);
  assert.equal(value?.elements.ornaments?.x, 0);
  assert.equal(value?.ornamentStyle, 'simple');
  assert.equal(setOrnamentStyle(setOrnamentStyle(null, 'none'), undefined), null);
  assert.throws(() => setOrnamentStyle(null, 'url(bad)' as never));
  assert.throws(() => setHomeSize(null, ORNAMENT_CONTROLS[0], 21));
});

test('per-corner edits inherit and reset without deleting other settings', async () => {
  const { setHomeOffset } = await import('../src/lib/tvAppearancePosition');
  let value = setOrnamentCorner(null, 'top-left', 'visible', false);
  assert.equal(validateTvAppearance(value), true);
  value = setHomeSize(value, HOME_SIZE_CONTROLS[0], 55);
  value = setHomeSize(value, HOME_SIZE_CONTROLS[0], null);
  assert.equal(value?.ornamentCorners?.['top-left']?.visible, false);
  value = setHomeOffset(value, 'logo', { x: 2, y: 0 });
  value = setHomeOffset(value, 'logo', { x: 0, y: 0 });
  assert.equal(value?.ornamentCorners?.['top-left']?.visible, false);
  value = setOrnamentStyle(value, 'simple');
  value = setOrnamentCorner(value, 'top-right', 'width', 15);
  value = setOrnamentCorner(value, 'top-right', 'x', 0);
  value = setOrnamentCorner(value, 'top-right', 'y', 3);
  assert.equal(validateTvAppearance(value), true);
  value = setOrnamentCorner(value, 'top-right', 'x', null);
  assert.equal(value?.ornamentCorners?.['top-right']?.width, 15);
  assert.equal(value?.ornamentStyle, 'simple');
  assert.throws(() => setOrnamentCorner(value, 'top-left', 'width', 21));
  assert.throws(() => setOrnamentCorner(value, 'top-left', 'visible', 1));
  assert.throws(() => setOrnamentCorner(value, 'bad' as never, 'width', 8));
  assert.equal(setOrnamentCorner(setOrnamentCorner(null, 'bottom-left', 'visible', false), 'bottom-left', 'visible', true), null);
});

test('custom image selection preserves other appearance settings and can be removed', () => {
  const before = setOrnamentCorner(null, 'bottom-left', 'visible', false);
  const changed = setOrnamentImage(before, 'med-example-ab12');
  assert.equal(changed?.ornamentStyle, 'custom');
  assert.equal(changed?.ornamentImageId, 'med-example-ab12');
  assert.equal(validateTvAppearance(changed), true);
  assert.deepEqual(setOrnamentImage(changed, null), before);
  assert.throws(() => setOrnamentImage(before, 'https://evil.test/img'));
  assert.equal(setOrnamentImage(setOrnamentImage(null, 'med-test-ab12'), null), null);
});

test('card size controls reset independently and are bounded to a grid cell', () => {
  const cardWidth = HOME_SIZE_CONTROLS.find(c => c.id === 'guide-card-width')!;
  const cardHeight = HOME_SIZE_CONTROLS.find(c => c.id === 'guide-card-height')!;
  const appWidth = HOME_SIZE_CONTROLS.find(c => c.id === 'guide-app-width')!;
  let value = setHomeSize(null, cardWidth, 75);
  value = setHomeSize(value, cardHeight, 80);
  value = setHomeSize(value, appWidth, 90);
  assert.equal(validateTvAppearance(value), true);
  assert.equal(homeSize(value, 'guide-card-width'), 75);
  value = setHomeSize(value, cardWidth, null);
  assert.equal(homeSize(value, 'guide-card-width'), undefined);
  assert.equal(homeSize(value, 'guide-card-height'), 80);
  assert.equal(homeSize(value, 'guide-app-width'), 90);
  assert.throws(() => setHomeSize(value, cardWidth, 59));
  assert.throws(() => setHomeSize(value, cardWidth, 101));
  assert.equal(homeSize({ version: 1, elements: { guideCard: { width: 20 } } }, 'guide-card-width'), undefined);
});
