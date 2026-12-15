import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeScreenAction } from '../src/lib/tvHomeNavigation';
test('home story opens and returns with the remote without wrapping navigation', () => {
  assert.equal(homeScreenAction('down', false), 'story');
  assert.equal(homeScreenAction('ok', false), 'story');
  assert.equal(homeScreenAction('up', true), 'home');
  assert.equal(homeScreenAction('back', true), 'home');
  assert.equal(homeScreenAction('left', true), 'sidebar');
  assert.equal(homeScreenAction('right', false), null);
});
