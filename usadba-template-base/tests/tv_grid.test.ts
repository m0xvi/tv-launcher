import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveGrid } from '../src/lib/tvGrid';
test('D-pad grid moves one neighbour without wraparound or phantom items', () => {
  assert.equal(moveGrid(0, 7, 4, 'left'), 0);
  assert.equal(moveGrid(3, 7, 4, 'right'), 3);
  assert.equal(moveGrid(2, 7, 4, 'down'), 6);
  assert.equal(moveGrid(3, 7, 4, 'down'), 6);
  assert.equal(moveGrid(4, 7, 4, 'up'), 0);
  assert.equal(moveGrid(6, 7, 4, 'right'), 6);
  assert.equal(moveGrid(7, 9, 4, 'down'), 8);
  assert.equal(moveGrid(5, 7, 4, 'left'), 4);
});
