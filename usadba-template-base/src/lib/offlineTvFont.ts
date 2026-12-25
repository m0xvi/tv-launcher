import { TV_FONT_ID } from '../../server/tvAppearance';

/** At most two font records (one per role) per origin, never credentials or guest data. */
export const FONT_CACHE_DB = 'smart-hotel-tv-font-v1';
export const MAX_CACHED_FONT_BYTES = 4 * 1024 * 1024;
const STORE = 'fonts';
export type FontSlot = 'body' | 'display';
type Cached = { slot: FontSlot; roomId: string; session: string; id: string; data: ArrayBuffer };
const validScope = (roomId: string, session: string, id: string) => Boolean(roomId && roomId.length <= 200 && /^[0-9a-f]{32}$/.test(session) && TV_FONT_ID.test(id));
function validBytes(data: unknown): data is ArrayBuffer {
  if (!(data instanceof ArrayBuffer) || data.byteLength < 12 || data.byteLength > MAX_CACHED_FONT_BYTES) return false;
  const bytes = new Uint8Array(data, 0, 4);
  return (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) ||
    (bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4f);
}
function openStore(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(FONT_CACHE_DB, 1); let settled = false;
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'slot' }); };
    request.onerror = () => { if (!settled) { settled = true; reject(request.error); } };
    request.onblocked = () => { if (!settled) { settled = true; reject(new Error('Font cache unavailable')); } };
    request.onsuccess = () => { if (settled) request.result.close(); else { settled = true; resolve(request.result); } };
  });
}

/** Read either slot: the same file can serve both roles without duplicating it. */
export async function readCachedTvFont(factory: IDBFactory, roomId: string, session: string, id: string): Promise<ArrayBuffer | null> {
  if (!validScope(roomId, session, id)) return null;
  let db: IDBDatabase | undefined;
  try {
    db = await openStore(factory);
    const records = await new Promise<Cached[]>((resolve, reject) => {
      const tx = db!.transaction(STORE, 'readonly'); const store = tx.objectStore(STORE);
      const result: Cached[] = [];
      for (const slot of ['body', 'display'] as const) {
        const request = store.get(slot);
        request.onsuccess = () => { if (request.result) result.push(request.result as Cached); };
      }
      tx.oncomplete = () => resolve(result); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
    const match = records.find(r => (r.slot === 'body' || r.slot === 'display') && r.roomId === roomId && r.session === session && r.id === id && validBytes(r.data));
    return match?.data ?? null;
  } catch { return null; } finally { db?.close(); }
}

/** Atomic replacement of one slot. Failures and quota limits never evict the old record. */
export async function writeCachedTvFont(factory: IDBFactory, slot: FontSlot, roomId: string, session: string, id: string, data: ArrayBuffer, signal?: AbortSignal): Promise<boolean> {
  if ((slot !== 'body' && slot !== 'display') || !validScope(roomId, session, id) || !validBytes(data) || signal?.aborted) return false;
  let db: IDBDatabase | undefined;
  try {
    db = await openStore(factory);
    if (signal?.aborted) return false;
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE, 'readwrite');
      const cancel = () => { try { tx.abort(); } catch { /* already finished */ } };
      const finish = () => signal?.removeEventListener('abort', cancel);
      signal?.addEventListener('abort', cancel, { once: true });
      tx.objectStore(STORE).put({ slot, roomId, session, id, data } satisfies Cached);
      tx.oncomplete = () => { finish(); resolve(); }; tx.onerror = () => { finish(); reject(tx.error); }; tx.onabort = () => { finish(); reject(tx.error); };
    });
    return true;
  } catch { return false; } finally { db?.close(); }
}
