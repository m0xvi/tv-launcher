/** One bounded public ornament per origin. No guest media, credentials, or general API cache. */
export const MAX_ORNAMENT_CACHE_BYTES = 2 * 1024 * 1024;
export const ORNAMENT_CACHE_DB = 'smart-hotel-tv-ornament-v1';
const STORE = 'ornament';
const KEY = 'current';
const ID = /^med-[a-z0-9]+-[a-z0-9]{1,8}$/;
type Saved = { key: string; id: string; blob: Blob };

function openStore(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(ORNAMENT_CACHE_DB, 1);
    let settled = false;
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'key' }); };
    request.onerror = () => { if (!settled) { settled = true; reject(request.error); } };
    request.onblocked = () => { if (!settled) { settled = true; reject(new Error('Cache unavailable')); } };
    request.onsuccess = () => { if (settled) request.result.close(); else { settled = true; resolve(request.result); } };
  });
}

async function validImage(blob: Blob): Promise<boolean> {
  if (!(blob instanceof Blob) || blob.size < 12 || blob.size > MAX_ORNAMENT_CACHE_BYTES) return false;
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (blob.type === 'image/png') return [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
  if (blob.type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (blob.type === 'image/webp') return String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  return false;
}

/** Fail closed: mismatched, corrupt, oversized or inaccessible data is never returned. */
export async function readCachedOrnament(factory: IDBFactory, id: string): Promise<Blob | null> {
  if (!ID.test(id)) return null;
  let db: IDBDatabase | undefined;
  try {
    db = await openStore(factory);
    const saved = await new Promise<Saved | undefined>((resolve, reject) => {
      const tx = db!.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(KEY);
      let result: Saved | undefined;
      request.onsuccess = () => { result = request.result as Saved | undefined; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return saved?.id === id && await validImage(saved.blob) ? saved.blob : null;
  } catch { return null; } finally { db?.close(); }
}

/** A single atomic record bounds storage; quota failures leave the previous record intact. */
export async function writeCachedOrnament(factory: IDBFactory, id: string, blob: Blob, signal?: AbortSignal): Promise<boolean> {
  if (!ID.test(id)) return false;
  let db: IDBDatabase | undefined;
  try {
    if (signal?.aborted || !await validImage(blob)) return false;
    db = await openStore(factory);
    if (signal?.aborted) return false;
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE, 'readwrite');
      const cancel = () => { try { tx.abort(); } catch { /* Already finished. */ } };
      const finish = () => signal?.removeEventListener('abort', cancel);
      signal?.addEventListener('abort', cancel, { once: true });
      tx.objectStore(STORE).put({ key: KEY, id, blob } satisfies Saved);
      tx.oncomplete = () => { finish(); resolve(); };
      tx.onerror = () => { finish(); reject(tx.error); };
      tx.onabort = () => { finish(); reject(tx.error); };
    });
    return true;
  } catch { return false; } finally { db?.close(); }
}

/** Fetch only a public same-origin asset, without cookies or auth headers; cap actual bytes read. */
export async function fetchPublicOrnament(id: string, signal: AbortSignal): Promise<Blob | null> {
  if (!ID.test(id)) return null;
  try {
    const response = await fetch(`/api/media/${id}`, { method: 'GET', credentials: 'omit', mode: 'same-origin', redirect: 'error', signal });
    if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) { await response.body.cancel(); return null; }
    const length = Number(response.headers.get('content-length') || 0);
    if (!Number.isFinite(length) || length < 0 || length > MAX_ORNAMENT_CACHE_BYTES) { await response.body.cancel(); return null; }
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_ORNAMENT_CACHE_BYTES || signal.aborted) { await reader.cancel(); return null; }
        parts.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
    const blob = new Blob([bytes], { type });
    return await validImage(blob) ? blob : null;
  } catch { return null; }
}
