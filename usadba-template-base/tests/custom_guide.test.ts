import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customGuideLevel } from '../src/lib/customGuide';
import type { CustomGuideNode } from '../server/types';

test('custom guide preserves hierarchical navigation and exposes parent descriptions', () => {
  const roots: CustomGuideNode[] = [{ id: 'pool', title: 'Бассейн', description: 'Полный текст', children: [
    { id: 'hours', title: 'Время работы', description: 'Уточните', children: [] },
  ] }];
  assert.equal(customGuideLevel(roots, []).items[0].id, 'pool');
  const inside = customGuideLevel(roots, [0]);
  assert.equal(inside.offset, 1);
  assert.equal(inside.items[0].description, 'Полный текст');
  assert.equal(inside.items[1].id, 'hours');
  assert.equal(customGuideLevel(roots, [5]).items[0].id, 'pool');
});
