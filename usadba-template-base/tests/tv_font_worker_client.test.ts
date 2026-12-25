import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_FONT_OUTPUT_BYTES } from '../server/fontSanitizer/sanitize';
import { fontWorkerConfigured, requestSanitizedFont } from '../server/fontSanitizer/client';

test('worker client fails closed on untrusted responses and bounds actual response bytes', async () => {
  const original = globalThis.fetch;
  const prev = { enabled: process.env.FONT_UPLOADS_ENABLED, token: process.env.FONT_WORKER_TOKEN };
  const input = Buffer.from('774f46320000000000000000', 'hex');
  const output = Buffer.from('000100000000000000000000', 'hex');
  try {
    delete process.env.FONT_UPLOADS_ENABLED; process.env.FONT_WORKER_TOKEN = 'a'.repeat(64);
    assert.equal(fontWorkerConfigured(), false);
    assert.equal((await requestSanitizedFont(input)).ok, false);
    process.env.FONT_UPLOADS_ENABLED = '1'; process.env.FONT_WORKER_TOKEN = 'wrong';
    assert.equal(fontWorkerConfigured(), false);
    process.env.FONT_WORKER_TOKEN = 'a'.repeat(64);
    assert.equal(fontWorkerConfigured(), true);
    globalThis.fetch = async () => { throw new Error('worker offline'); };
    assert.equal((await requestSanitizedFont(input)).ok, false);
    globalThis.fetch = async () => new Response(output, { headers: { 'content-type': 'text/html' } });
    assert.equal((await requestSanitizedFont(input)).ok, false);
    globalThis.fetch = async () => new Response(output, { headers: { 'content-type': 'font/otf' } });
    assert.equal((await requestSanitizedFont(input)).ok, false);
    globalThis.fetch = async () => new Response(output, { headers: { 'content-type': 'font/ttf', 'content-length': String(MAX_FONT_OUTPUT_BYTES + 1) } });
    assert.equal((await requestSanitizedFont(input)).ok, false);
    globalThis.fetch = async () => new Response(new Uint8Array(MAX_FONT_OUTPUT_BYTES + 1), { headers: { 'content-type': 'font/ttf' } });
    assert.equal((await requestSanitizedFont(input)).ok, false);
    globalThis.fetch = async () => new Response('bad', { status: 422 });
    assert.deepEqual(await requestSanitizedFont(input), { ok: false, reason: 'invalid' });
    globalThis.fetch = async () => new Response(output, { headers: { 'content-type': 'font/ttf' } });
    const cancelled = new AbortController(); cancelled.abort();
    assert.equal((await requestSanitizedFont(input, cancelled.signal)).ok, false);
    const result = await requestSanitizedFont(input);
    assert.equal(result.ok, true);
    if (result.ok) assert.deepEqual(result.data, output);
  } finally {
    globalThis.fetch = original;
    if (prev.enabled === undefined) delete process.env.FONT_UPLOADS_ENABLED; else process.env.FONT_UPLOADS_ENABLED = prev.enabled;
    if (prev.token === undefined) delete process.env.FONT_WORKER_TOKEN; else process.env.FONT_WORKER_TOKEN = prev.token;
  }
});
