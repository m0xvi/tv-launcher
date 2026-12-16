import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedSettings } from '../src/lib/changedSettings';

test('only locally edited fields are submitted and unchanged nested data is not overwritten', () => {
  const before = { title: 'Отель', customGuide: [{ id: 'one' }], wifi: true };
  assert.deepEqual(changedSettings({ title: 'Усадьба', customGuide: [{ id: 'one' }], wifi: true }, before), { title: 'Усадьба' });
  assert.deepEqual(changedSettings({ customGuide: [] }, before), { customGuide: [] });
});
