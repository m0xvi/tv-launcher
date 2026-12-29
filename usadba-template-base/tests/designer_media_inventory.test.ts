import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { compareLabMediaInventory, makeLabMediaInventory } from '../experiments/designer-media-inventory';

const no = { matches: false, restoreAuthorized: false };
const yes = { matches: true, restoreAuthorized: false };
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-media-inventory-'));
  fs.mkdirSync(path.join(root, 'nested'));
  fs.writeFileSync(path.join(root, 'nested', 'synthetic.txt'), 'one');
  fs.writeFileSync(path.join(root, 'second.bin'), 'two');
  return root;
}

test('inventory detects removed, substituted, renamed and extra files without authorizing restore', () => {
  const root = setup();
  try {
    const expected = makeLabMediaInventory(root);
    assert.equal(expected.files.length, 2);
    assert.deepEqual(compareLabMediaInventory(root, expected), yes);
    const file = path.join(root, 'nested', 'synthetic.txt');
    fs.writeFileSync(file, 'ONE'); // same byte length
    assert.deepEqual(compareLabMediaInventory(root, expected), no);
    fs.writeFileSync(file, 'one');
    fs.renameSync(file, path.join(root, 'nested', 'renamed.txt'));
    assert.deepEqual(compareLabMediaInventory(root, expected), no);
    fs.renameSync(path.join(root, 'nested', 'renamed.txt'), file);
    fs.unlinkSync(file);
    assert.deepEqual(compareLabMediaInventory(root, expected), no);
    fs.writeFileSync(file, 'one');
    fs.writeFileSync(path.join(root, 'extra'), '');
    assert.deepEqual(compareLabMediaInventory(root, expected), no);
    fs.unlinkSync(path.join(root, 'extra'));
    assert.deepEqual(compareLabMediaInventory(root, expected), yes);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('symlinks, unsupported entries, invalid inventories and inaccessible roots fail closed', () => {
  const root = setup();
  try {
    const expected = makeLabMediaInventory(root);
    for (const invalid of [null, {}, { ...expected, version: 2 }, { ...expected, extra: true }, { version: 1, files: [{ path: '../outside', bytes: 1, sha256: 'x' }] }]) {
      assert.deepEqual(compareLabMediaInventory(root, invalid), no);
    }
    fs.symlinkSync(path.join(root, 'second.bin'), path.join(root, 'link'));
    assert.deepEqual(compareLabMediaInventory(root, expected), no);
    assert.throws(() => makeLabMediaInventory(root), /Media inventory unavailable/);
    assert.deepEqual(compareLabMediaInventory(path.join(root, 'not-present'), expected), no);
    fs.unlinkSync(path.join(root, 'link'));
    const large = path.join(root, 'oversized');
    const fd = fs.openSync(large, 'w');
    try { fs.ftruncateSync(fd, 100 * 1024 * 1024 + 1); } finally { fs.closeSync(fd); }
    assert.deepEqual(compareLabMediaInventory(root, expected), no);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('old backup without an independent inventory is not accepted as verified', () => {
  const root = setup();
  try {
    assert.deepEqual(compareLabMediaInventory(root, undefined), no);
    fs.rmSync(path.join(root, 'nested'), { recursive: true }); fs.unlinkSync(path.join(root, 'second.bin'));
    const empty = makeLabMediaInventory(root);
    assert.deepEqual(empty.files, []);
    assert.deepEqual(compareLabMediaInventory(root, empty), yes);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
