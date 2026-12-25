import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import sharp from 'sharp';
import { MAX_ORNAMENT_CACHE_BYTES, ORNAMENT_CACHE_DB, fetchPublicOrnament, readCachedOrnament, writeCachedOrnament } from '../src/lib/offlineOrnament';

async function sample() { return new Blob([new Uint8Array(await sharp({ create: { width: 4, height: 4, channels: 4, background: '#123456' } }).png().toBuffer())], { type: 'image/png' }); }

test('cache is one bounded, ID-matched, validated public image and preserves old record on failure', async () => {
  const db = new IDBFactory(); const blob = await sample();
  assert.equal(await writeCachedOrnament(db, 'med-a-1234', blob), true);
  assert.equal((await readCachedOrnament(db, 'med-a-1234'))?.size, blob.size);
  assert.equal(await readCachedOrnament(db, 'med-b-5678'), null);
  assert.equal(await writeCachedOrnament(db, '../med-b-5678', blob), false);
  assert.equal(await writeCachedOrnament(db, 'med-b-5678', new Blob(['<svg>'], { type: 'image/png' })), false);
  assert.equal(await writeCachedOrnament(db, 'med-b-5678', new Blob([new Uint8Array(MAX_ORNAMENT_CACHE_BYTES + 1)], { type: 'image/png' })), false);
  assert.ok(await readCachedOrnament(db, 'med-a-1234'));
  const aborted = new AbortController(); aborted.abort();
  assert.equal(await writeCachedOrnament(db, 'med-b-5678', blob, aborted.signal), false);
  assert.ok(await readCachedOrnament(db, 'med-a-1234'));
  assert.equal(await writeCachedOrnament(db, 'med-b-5678', blob), true);
  assert.equal(await readCachedOrnament(db, 'med-a-1234'), null);
  assert.ok(await readCachedOrnament(db, 'med-b-5678'));
  const request = db.open(ORNAMENT_CACHE_DB, 1);
  const connection = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  await new Promise<void>((resolve, reject) => { const tx = connection.transaction('ornament', 'readwrite'); tx.objectStore('ornament').put({ key: 'current', id: 'med-b-5678', blob: new Blob(['bad'], { type: 'image/png' }) }); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  connection.close();
  assert.equal(await readCachedOrnament(db, 'med-b-5678'), null);
});

test('unavailable storage fails closed', async () => {
  const blocked = { open: () => { throw new Error('unavailable'); } } as unknown as IDBFactory;
  assert.equal(await readCachedOrnament(blocked, 'med-a-1234'), null);
  assert.equal(await writeCachedOrnament(blocked, 'med-a-1234', await sample()), false);
});

test('network fetch omits credentials and rejects bad, oversized, private or unsafe responses', async () => {
  const original = globalThis.fetch; const blob = await sample();
  try {
    let calls = 0;
    globalThis.fetch = async (url, opts) => {
      calls++;
      assert.equal(url, '/api/media/med-a-1234');
      assert.equal(opts?.credentials, 'omit'); assert.equal(opts?.mode, 'same-origin'); assert.equal(opts?.redirect, 'error');
      assert.equal(opts?.headers, undefined);
      return new Response(blob, { status: 200, headers: { 'content-type': 'image/png' } });
    };
    const signal = new AbortController().signal;
    assert.equal((await fetchPublicOrnament('med-a-1234', signal))?.size, blob.size);
    assert.equal(await fetchPublicOrnament('../secret', signal), null); assert.equal(calls, 1);
    globalThis.fetch = async () => new Response('private', { status: 401 });
    assert.equal(await fetchPublicOrnament('med-a-1234', signal), null);
    globalThis.fetch = async () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } });
    assert.equal(await fetchPublicOrnament('med-a-1234', signal), null);
    globalThis.fetch = async () => new Response('<html/>', { headers: { 'content-type': 'image/png' } });
    assert.equal(await fetchPublicOrnament('med-a-1234', signal), null);
    globalThis.fetch = async () => new Response(new Uint8Array(MAX_ORNAMENT_CACHE_BYTES + 1), { headers: { 'content-type': 'image/png' } });
    assert.equal(await fetchPublicOrnament('med-a-1234', signal), null);
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal(await fetchPublicOrnament('med-a-1234', signal), null);
  } finally { globalThis.fetch = original; }
});
