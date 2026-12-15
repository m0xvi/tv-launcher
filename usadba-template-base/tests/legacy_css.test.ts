import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';

// WebView 90 ignores CSS cascade layers. Keep core TV and admin utilities outside them.
test('TV and admin utility styles remain available to older WebView', async () => {
  const input = await readFile('src/index.css', 'utf8');
  const result = await postcss([tailwindcss('./tailwind.config.cjs')]).process(input, { from: 'src/index.css' });
  const root = postcss.parse(result.css);
  root.walkAtRules('layer', () => assert.fail('Uncompiled CSS layer is not supported by WebView 90'));
  const selectors = new Set<string>();
  root.walkRules(rule => selectors.add(rule.selector));
  for (const selector of [
    '.flex', '.grid', '.rounded-md', '.ring-2',
    '.bg-\\[\\#172019\\]\\/72', '.border-white\\/12',
  ]) {
    assert.ok([...selectors].some(value => value.includes(selector)), `Missing CSS utility ${selector}`);
  }
});
