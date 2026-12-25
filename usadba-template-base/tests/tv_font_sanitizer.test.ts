import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFontSanitizer, MAX_FONT_INPUT_BYTES, MAX_FONT_OUTPUT_BYTES } from '../server/fontSanitizer/sanitize';

const input = Buffer.from('774f46320000000000000000', 'hex');

test('font worker rejects malformed input, overload and untrusted paths; deletes temporary files', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'font-worker-test-'));
  const worker = path.join(temp, 'worker');
  await fs.writeFile(worker, `#!${process.execPath}\nconst fs = require('fs'); setTimeout(() => fs.writeFileSync(process.argv[3], Buffer.from('000100000000000000000000', 'hex')), 100);\n`, { mode: 0o700 });
  try {
    assert.throws(() => createFontSanitizer({ executable: 'ots-sanitize' }));
    const sanitize = createFontSanitizer({ executable: worker, tempRoot: temp });
    assert.deepEqual(await sanitize(Buffer.from('fake font')), { ok: false, reason: 'invalid' });
    assert.deepEqual(await sanitize(Buffer.alloc(MAX_FONT_INPUT_BYTES + 1)), { ok: false, reason: 'invalid' });
    const first = sanitize(input);
    assert.deepEqual(await sanitize(input), { ok: false, reason: 'busy' });
    const result = await first;
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.mime, 'font/ttf');
    assert.deepEqual(await fs.readdir(temp), ['worker']);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('worker fails closed on invalid output, oversized output, crashes and timeout', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'font-worker-errors-'));
  const worker = path.join(temp, 'worker');
  const makeWorker = async (body: string) => fs.writeFile(worker, `#!${process.execPath}\n${body}\n`, { mode: 0o700 });
  try {
    await makeWorker("require('fs').writeFileSync(process.argv[3], 'not a font');");
    assert.deepEqual(await createFontSanitizer({ executable: worker, tempRoot: temp })(input), { ok: false, reason: 'failed' });
    await makeWorker(`require('fs').writeFileSync(process.argv[3], Buffer.alloc(${MAX_FONT_OUTPUT_BYTES + 1}));`);
    assert.deepEqual(await createFontSanitizer({ executable: worker, tempRoot: temp })(input), { ok: false, reason: 'failed' });
    await makeWorker("require('fs').symlinkSync(process.argv[2], process.argv[3]);");
    assert.deepEqual(await createFontSanitizer({ executable: worker, tempRoot: temp })(input), { ok: false, reason: 'failed' });
    await makeWorker("process.stdout.write('x'.repeat(100000));");
    assert.deepEqual(await createFontSanitizer({ executable: worker, tempRoot: temp })(input), { ok: false, reason: 'failed' });
    await makeWorker('process.exit(1);');
    assert.deepEqual(await createFontSanitizer({ executable: worker, tempRoot: temp })(input), { ok: false, reason: 'failed' });
    await makeWorker('setTimeout(() => {}, 5000);');
    assert.deepEqual(await createFontSanitizer({ executable: worker, tempRoot: temp, timeoutMs: 100 })(input), { ok: false, reason: 'failed' });
    assert.deepEqual(await fs.readdir(temp), ['worker']);
    assert.deepEqual(await createFontSanitizer({ executable: path.join(temp, 'missing'), tempRoot: temp })(input), { ok: false, reason: 'failed' });
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('real OTS sanitizes Cyrillic WOFF2 and rejects damaged input', { skip: !process.env.OTS_SANITIZE_PATH }, async () => {
  const sanitize = createFontSanitizer({ executable: process.env.OTS_SANITIZE_PATH! });
  const source = await fs.readFile('node_modules/@fontsource/inter/files/inter-cyrillic-400-normal.woff2');
  const result = await sanitize(source);
  assert.equal(result.ok, true);
  if (result.ok) { assert.equal(result.mime, 'font/ttf'); assert.ok(result.data.length > 12); }
  assert.deepEqual(await sanitize(input), { ok: false, reason: 'failed' });
});
