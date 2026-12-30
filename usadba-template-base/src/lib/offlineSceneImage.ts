/** Public raster scene images only: no credentials or guest media are stored. */
export const SCENE_IMAGE_CACHE_DB = 'smart-hotel-tv-scene-image-v1';
export const MAX_SCENE_IMAGES = 20;
export const MAX_SCENE_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_SCENE_IMAGE_TOTAL_BYTES = 24 * 1024 * 1024;
const STORE = 'images';
const ID = /^med-[a-z0-9]+-[a-z0-9]{1,8}$/;
type Cached = { id: string; roomId: string; session: string; savedAt: number; blob: Blob };
const validScope = (roomId: string, session: string, id: string) => Boolean(roomId && roomId.length <= 200 && /^[0-9a-f]{32}$/.test(session) && ID.test(id));
async function validImage(blob: Blob): Promise<boolean> {
  if (!(blob instanceof Blob) || blob.size < 12 || blob.size > MAX_SCENE_IMAGE_BYTES) return false;
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (blob.type === 'image/png') return [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v);
  if (blob.type === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (blob.type === 'image/webp') return String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP';
  return false;
}
function openStore(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(SCENE_IMAGE_CACHE_DB, 1); let settled = false;
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onerror = () => { if (!settled) { settled = true; reject(req.error); } };
    req.onblocked = () => { if (!settled) { settled = true; reject(new Error('Scene image cache unavailable')); } };
    req.onsuccess = () => { if (settled) req.result.close(); else { settled = true; resolve(req.result); } };
  });
}
export async function readCachedSceneImage(factory: IDBFactory, roomId: string, session: string, id: string): Promise<Blob | null> {
  if (!validScope(roomId, session, id)) return null;
  let db: IDBDatabase | undefined;
  try {
    db = await openStore(factory);
    const row = await new Promise<Cached | undefined>((resolve, reject) => {
      const tx = db!.transaction(STORE, 'readonly'); const req = tx.objectStore(STORE).get(id); let result: Cached | undefined;
      req.onsuccess = () => { result = req.result as Cached | undefined; };
      tx.oncomplete = () => resolve(result); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
    return row?.id === id && row.roomId === roomId && row.session === session && await validImage(row.blob) ? row.blob : null;
  } catch { return null; } finally { db?.close(); }
}
export async function writeCachedSceneImage(factory: IDBFactory, roomId: string, session: string, id: string, blob: Blob, signal?: AbortSignal): Promise<boolean> {
  if (!validScope(roomId, session, id) || signal?.aborted) return false;
  let db: IDBDatabase | undefined;
  try {
    if (!await validImage(blob) || signal?.aborted) return false;
    db = await openStore(factory);
    if (signal?.aborted) return false;
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE, 'readwrite'); const store = tx.objectStore(STORE);
      const cancel = () => { try { tx.abort(); } catch { /* complete */ } };
      const finish = () => signal?.removeEventListener('abort', cancel);
      signal?.addEventListener('abort', cancel, { once: true });
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = req.result as Cached[];
        const candidates = rows.filter(row => row && row.roomId === roomId && row.session === session && row.id !== id && typeof row.id === 'string' && ID.test(row.id) && row.blob instanceof Blob && row.blob.size >= 12 && row.blob.size <= MAX_SCENE_IMAGE_BYTES && Number.isFinite(row.savedAt))
          .sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id));
        let total = blob.size; const keep = new Set<string>();
        for (const row of candidates) {
          if (keep.size >= MAX_SCENE_IMAGES - 1 || total + row.blob.size > MAX_SCENE_IMAGE_TOTAL_BYTES) continue;
          keep.add(row.id); total += row.blob.size;
        }
        for (const row of rows) if (row && !keep.has(row.id)) store.delete(row.id);
        store.put({ id, roomId, session, savedAt: Date.now(), blob } satisfies Cached);
      };
      tx.oncomplete = () => { finish(); resolve(); }; tx.onerror = () => { finish(); reject(tx.error); }; tx.onabort = () => { finish(); reject(tx.error); };
    });
    return true;
  } catch { return false; } finally { db?.close(); }
}
/** Anonymous same-origin fetch: private assets cannot be cached through this path. */
export async function fetchSceneImage(id: string, signal: AbortSignal): Promise<Blob | null> {
  if (!ID.test(id)) return null;
  try {
    const response = await fetch(`/api/media/${id}`, { method: 'GET', credentials: 'omit', mode: 'same-origin', redirect: 'error', signal });
    if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) { await response.body.cancel(); return null; }
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > MAX_SCENE_IMAGE_BYTES)) { await response.body.cancel(); return null; }
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        total += value.byteLength;
        if (total > MAX_SCENE_IMAGE_BYTES || signal.aborted) { await reader.cancel(); return null; }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    if (signal.aborted) return null;
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const blob = new Blob([bytes], { type });
    return await validImage(blob) ? blob : null;
  } catch { return null; }
}
