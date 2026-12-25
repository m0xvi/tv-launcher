import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import { HomeSizeEditor } from '../src/components/admin/HomeSizeEditor';
import { HOME_SIZE_CONTROLS, homeSize, setHomeSize } from '../src/lib/tvAppearanceControls';
import { validateTvAppearance } from '../server/tvAppearance';

test('home size editor exposes precise values, sliders and a separate reset for each size', () => {
  const html = renderToStaticMarkup(createElement(HomeSizeEditor, { property: {} as import('../server/types').Property, value: null, onChange: () => {} }));
  for (const control of HOME_SIZE_CONTROLS) assert.match(html, new RegExp(control.label));
  assert.equal((html.match(/type="range"/g) || []).length, HOME_SIZE_CONTROLS.length);
  assert.equal((html.match(/type="number"/g) || []).length, HOME_SIZE_CONTROLS.length + 2);
  assert.equal((html.match(/>Сброс<\/button>/g) || []).length, HOME_SIZE_CONTROLS.length);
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
