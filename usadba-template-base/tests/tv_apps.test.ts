import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLaunchableApps } from '../src/lib/tvApps';

test('launchable apps are validated and deduplicated', () => {
  const list = parseLaunchableApps(JSON.stringify([
    { name: 'Видео', packageName: 'com.example.video' },
    { name: 'Duplicate', packageName: 'com.example.video' },
    { name: 'Invalid', packageName: 'not a package' },
    { name: '', packageName: 'com.example.empty' },
  ]));
  assert.deepEqual(list, [{ name: 'Видео', packageName: 'com.example.video' }]);
  assert.throws(() => parseLaunchableApps('{}'));
});
