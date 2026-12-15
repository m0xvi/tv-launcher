import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tvBackground } from '../src/lib/tvBackground';
test('built-in background is updated without changing custom property images', () => {
  assert.equal(tvBackground('/backgrounds/usadba-manor.jpg'), '/backgrounds/usadba-manor-2x.jpg');
  assert.equal(tvBackground('/uploads/hotel.jpg'), '/uploads/hotel.jpg');
});
