import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WifiQrCard } from '../src/components/tv/WifiQrCard';

test('home hint settles while home and story transition remains animated', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.tv-about-arrow svg\s*\{\s*animation:\s*tvArrowHint 2\.4s ease-in-out 3;/);
  assert.match(css, /\.tv-home-scene\s*\{\s*transition:\s*transform 420ms/);
  assert.match(css, /\.tv-hotel-story\.is-open/);
});

test('Wi-Fi card is memoized and still renders its credentials and QR', () => {
  assert.equal((WifiQrCard as unknown as { $$typeof: symbol }).$$typeof, Symbol.for('react.memo'));
  const html = renderToStaticMarkup(createElement(WifiQrCard, { ssid: 'TestNetwork', password: 'sample-password' }));
  assert.match(html, /TestNetwork/);
  assert.match(html, /sample-password/);
  assert.match(html, /<svg/);
});
