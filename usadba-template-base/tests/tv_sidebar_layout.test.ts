import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('six home sidebar actions remain ordered without the sources placeholder', () => {
  const src = fs.readFileSync('src/components/tv/TvDisplay.tsx', 'utf8');
  const sidebar = src.slice(src.indexOf('const SIDE_NAV = ['), src.indexOf('] as const;', src.indexOf('const SIDE_NAV = [')));
  const ids = Array.from(sidebar.matchAll(/id: '([^']+)'/g), m => m[1]);
  assert.deepEqual(ids, ['home', 'tv', 'video', 'dining', 'guide', 'apps']);
  assert.match(src, /min-w-\[50px\].*rounded-xl/);
  assert.match(src, /SIDE_NAV\.length - 1/);
});
