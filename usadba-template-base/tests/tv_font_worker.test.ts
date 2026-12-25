import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createFontWorker } from '../server/fontSanitizer/worker';
import { createFontSanitizer, MAX_FONT_INPUT_BYTES } from '../server/fontSanitizer/sanitize';
import { promises as fs } from 'node:fs';

const token = 'a'.repeat(64);
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' };
const validOutput = Buffer.from('000100000000000000000000', 'hex');
async function listen(server: ReturnType<typeof createFontWorker>) {
  server.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function close(server: ReturnType<typeof createFontWorker>) {
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
}

test('private worker authenticates, bounds requests and returns sanitized data only', async () => {
  assert.throws(() => createFontWorker('weak', async () => ({ ok: false, reason: 'failed' })));
  let calls = 0;
  const server = createFontWorker(token, async () => { calls++; return { ok: true, data: validOutput, mime: 'font/ttf' }; });
  const base = await listen(server);
  try {
    assert.equal((await fetch(`${base}/sanitize`, { method: 'POST', body: 'hello' })).status, 401);
    assert.equal((await fetch(`${base}/sanitize`, { method: 'POST', headers: { ...headers, Authorization: `Bearer ${'b'.repeat(64)}` }, body: 'hello' })).status, 401);
    assert.equal((await fetch(`${base}/other`, { method: 'POST', headers, body: 'hello' })).status, 404);
    assert.equal((await fetch(`${base}/sanitize`, { method: 'GET', headers })).status, 404);
    assert.equal((await fetch(`${base}/sanitize`, { method: 'POST', headers: { ...headers, 'Content-Type': 'text/plain' }, body: 'hello' })).status, 415);
    assert.equal((await fetch(`${base}/sanitize`, { method: 'POST', headers: { ...headers, 'Content-Encoding': 'gzip' }, body: 'hello' })).status, 415);
    const response = await fetch(`${base}/sanitize`, { method: 'POST', headers, body: 'hello' });
    assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'font/ttf');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), validOutput); assert.equal(calls, 1);
    const oversized = await fetch(`${base}/sanitize`, { method: 'POST', headers, body: new Uint8Array(MAX_FONT_INPUT_BYTES + 1) });
    assert.equal(oversized.status, 413); assert.equal(calls, 1);
    const chunkedStatus = await new Promise<number>((resolve, reject) => {
      const req = request(`${base}/sanitize`, { method: 'POST', headers }, res => { resolve(res.statusCode!); res.resume(); });
      req.on('error', reject); req.write(Buffer.alloc(MAX_FONT_INPUT_BYTES)); req.end(Buffer.alloc(1));
    });
    assert.equal(chunkedStatus, 413); assert.equal(calls, 1);
  } finally { await close(server); }
});

test('worker rejects concurrent jobs, recovers after failure, and exposes no internal error', async () => {
  let release!: () => void; let started!: () => void;
  const running = new Promise<void>(resolve => { started = resolve; });
  const hold = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const server = createFontWorker(token, async () => {
    calls++; if (calls === 1) { started(); await hold; throw new Error('private detail'); }
    return { ok: false, reason: 'invalid' };
  });
  const base = await listen(server);
  try {
    const first = fetch(`${base}/sanitize`, { method: 'POST', headers, body: 'font' });
    await running;
    assert.equal((await fetch(`${base}/sanitize`, { method: 'POST', headers, body: 'font' })).status, 503);
    release(); const failed = await first;
    assert.equal(failed.status, 500); assert.equal(await failed.text(), 'Worker failed');
    assert.equal((await fetch(`${base}/sanitize`, { method: 'POST', headers, body: 'font' })).status, 422);
    assert.equal(calls, 2);
  } finally { release(); await close(server); }
});

test('aborted request releases the single job slot', async () => {
  const server = createFontWorker(token, async () => ({ ok: true, data: validOutput, mime: 'font/ttf' }));
  const base = await listen(server);
  try {
    await new Promise<void>((resolve, reject) => {
      const req = request(`${base}/sanitize`, { method: 'POST', headers });
      req.on('error', () => resolve());
      req.on('response', () => reject(new Error('unexpected response')));
      req.flushHeaders(); req.write('partial');
      setTimeout(() => req.destroy(), 20);
    });
    await new Promise(resolve => setTimeout(resolve, 30));
    const response = await fetch(`${base}/sanitize`, { method: 'POST', headers, body: 'font' });
    assert.equal(response.status, 200);
  } finally { await close(server); }
});

test('private transport with real OTS processes valid font and rejects damaged file', { skip: !process.env.OTS_SANITIZE_PATH }, async () => {
  const sanitize = createFontSanitizer({ executable: process.env.OTS_SANITIZE_PATH! });
  const server = createFontWorker(token, sanitize); const base = await listen(server);
  try {
    const font = await fs.readFile('node_modules/@fontsource/inter/files/inter-cyrillic-400-normal.woff2');
    const response = await fetch(`${base}/sanitize`, { method: 'POST', headers, body: font });
    assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'font/ttf');
    const output = Buffer.from(await response.arrayBuffer()); assert.equal(output.subarray(0, 4).toString('hex'), '00010000');
    const bad = await fetch(`${base}/sanitize`, { method: 'POST', headers, body: Buffer.from('774f46320000000000000000', 'hex') });
    assert.equal(bad.status, 503);
  } finally { await close(server); }
});
