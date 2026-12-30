import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidDesignerScene, parseDesignerScene } from '../server/designerScene';

test('scene model validates bounded visual elements and rejects active content', () => {
  const text = { id: 'heading', kind: 'text', x: 10, y: 5, width: 60, height: 20, visible: true, z: 1, text: 'Отель', color: '#123456', fontId: 'font-0123456789abcdef0123456789abcdef', fontSize: 48, background: '#ffffff', imageId: null };
  const block = { id: 'box', kind: 'block', x: 0, y: 0, width: 100, height: 100, visible: false, z: 0, imageId: 'med-abc-def' };
  assert.deepEqual(parseDesignerScene({ version: 1, elements: [text, block] }), { version: 1, elements: [text, block] });
  for (const element of [ { ...text, width: 101 }, { ...text, x: 60 }, { ...text, fontSize: NaN }, { ...text, text: 'a'.repeat(4001) }, { ...text, imageId: 'https://x' }, { ...text, background: 'url(x)' }, { ...text, html: '<script>' }, { ...block, fontSize: 30 } ]) {
    assert.throws(() => parseDesignerScene({ version: 1, elements: [element] }), InvalidDesignerScene);
  }
  assert.throws(() => parseDesignerScene({ version: 1, elements: [text, text] }), InvalidDesignerScene);
  assert.throws(() => parseDesignerScene({ version: 1, elements: new Array(1) }), InvalidDesignerScene);
});
