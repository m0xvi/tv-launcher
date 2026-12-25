import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTvAppearance } from '../server/tvAppearance';
import { dragHomeOffset, getHomeOffset, homeOffsetStyle, setHomeOffset } from '../src/lib/tvAppearancePosition';

test('positions preserve sizes and can be reset without erasing other settings', () => {
  const base = { version: 1 as const, elements: { logo: { width: 6, height: 8 } }, ornamentStyle: 'classic' as const };
  const changed = setHomeOffset(base, 'logo', { x: -3.5, y: 2 });
  assert.equal(validateTvAppearance(changed), true);
  assert.deepEqual(getHomeOffset(changed, 'logo'), { x: -3.5, y: 2 });
  assert.deepEqual(homeOffsetStyle(changed, 'logo'), { position: 'relative', left: '-3.5vw', top: '2vh' });
  assert.deepEqual(setHomeOffset(changed, 'logo', { x: 0, y: 0 }), base);
  assert.throws(() => setHomeOffset(null, 'logo', { x: 41, y: 0 }));
  assert.throws(() => setHomeOffset(null, 'logo', { x: 0, y: NaN }));
  assert.equal(validateTvAppearance({ version: 1, elements: { logo: { offsetX: 41 } } }), false);
  assert.equal(validateTvAppearance({ version: 1, elements: { logo: { offsetY: '-3' } } }), false);
});

test('preview dragging is bounded by the screen and by the allowed offset', () => {
  const box = { left: 128, top: 72, right: 384, bottom: 216 };
  assert.deepEqual(dragHomeOffset({ x: 0, y: 0 }, box, 128, 72, 1280, 720), { x: 10, y: 10 });
  assert.deepEqual(dragHomeOffset({ x: 0, y: 0 }, box, -900, -900, 1280, 720), { x: -10, y: -10 });
  assert.deepEqual(dragHomeOffset({ x: 0, y: 0 }, box, 9999, 9999, 1280, 720), { x: 40, y: 40 });
  assert.deepEqual(dragHomeOffset({ x: 5, y: -2 }, box, NaN, 1, 1280, 720), { x: 5, y: -2 });
  const sidebar = setHomeOffset(null, 'sidebar', { x: 2, y: -1 });
  assert.deepEqual(homeOffsetStyle(sidebar, 'sidebar'), { marginLeft: '2vw', marginTop: '-1vh' });
});

test('story offsets validate and reset independently from other screen settings', () => {
  const base = { version: 1 as const, elements: { heading: { fontSize: 52 }, storyText: { fontSize: 24 } }, fonts: { body: 'inter' as const } };
  let changed = setHomeOffset(base, 'storyText', { x: -4, y: 3 });
  changed = setHomeOffset(changed, 'storyHeading', { x: 1, y: -2 });
  assert.equal(validateTvAppearance(changed), true);
  assert.deepEqual(homeOffsetStyle(changed, 'storyText'), { position: 'relative', left: '-4vw', top: '3vh' });
  changed = setHomeOffset(changed, 'storyText', { x: 0, y: 0 });
  assert.equal(changed?.elements.storyText?.fontSize, 24);
  assert.equal(changed?.elements.storyText?.offsetX, undefined);
  assert.equal(changed?.elements.storyHeading?.offsetX, 1);
  assert.equal(changed?.elements.heading?.fontSize, 52);
  assert.equal(changed?.fonts?.body, 'inter');
});
