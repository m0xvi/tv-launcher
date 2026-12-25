import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTvAppearance } from '../server/tvAppearance';
import { validatePropertyPatch } from '../server/db';

test('appearance accepts bounded data and a reset to built-in design', () => {
  assert.equal(validateTvAppearance(null), true);
  const design = { version: 1, elements: { heading: { x: 10, y: 20, width: 50, height: 15, fontSize: 52 } }, ornamentStyle: 'classic' };
  assert.equal(validateTvAppearance(design), true);
  assert.doesNotThrow(() => validatePropertyPatch({ tvAppearance: design as never }));
});

test('appearance rejects arbitrary CSS, URLs, bad versions and unsafe geometry', () => {
  const bad = [
    { version: 2, elements: {} },
    { version: 1, elements: {}, font: 'https://example.invalid/font' },
    { version: 1, elements: {}, fonts: { body: 'url(https://evil.invalid/font)' } },
    { version: 1, elements: {}, fonts: { display: 'Georgia; color:red' } },
    { version: 1, elements: {}, fonts: { body: 42 } },
    { version: 1, elements: {}, fonts: { third: 'inter' } },
    { version: 1, elements: {}, fonts: [] },
    { version: 1, elements: { evil: {} } },
    { version: 1, elements: { heading: { css: 'url(evil)' } } },
    { version: 1, elements: { heading: { x: -1 } } },
    { version: 1, elements: { heading: { x: 95, width: 10 } } },
    { version: 1, elements: { buttons: { fontSize: Infinity } } },
    { version: 1, elements: {}, ornamentStyle: 'url(evil)' },
    { version: 1, elements: {}, ornamentImageId: 'https://evil.test/x' },
    { version: 1, elements: {}, ornamentImageId: '../med-x-y' },
    { version: 1, elements: {}, ornamentImageId: 7 },
    { version: 1, elements: {}, ornamentCorners: { 'top-left': { width: 21 } } },
    { version: 1, elements: {}, ornamentCorners: { 'top-left': { x: -1 } } },
    { version: 1, elements: {}, ornamentCorners: { 'top-left': { visible: 'false' } } },
    { version: 1, elements: {}, ornamentCorners: { 'top-left': { css: 'url(evil)' } } },
    { version: 1, elements: {}, ornamentCorners: { bad: { visible: false } } },
    { version: 1, elements: {}, ornamentCorners: [] },
    [], 'x',
  ];
  for (const value of bad) {
    assert.equal(validateTvAppearance(value), false, JSON.stringify(value));
    assert.throws(() => validatePropertyPatch({ tvAppearance: value as never }));
  }
});
