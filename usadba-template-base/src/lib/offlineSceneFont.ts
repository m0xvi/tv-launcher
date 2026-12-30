import { TV_FONT_ID } from '../../server/tvAppearance';

/** Three scene fonts and 12 MiB at most per origin; no credentials or guest data. */
export const SCENE_FONT_CACHE_DB = 'smart-hotel-tv-scene-font-v1';
export const MAX_SCENE_FONT_BYTES = 8 * 1024 * 1024;
export const MAX_SCENE_FONT_TOTAL_BYTES = 12 * 1024 * 1024;
const STORE = 'fonts';
const MAX_RECORDS = 3;
type Cached = { id: string; roomId: string; session: string; savedAt: number; data: ArrayBuffer };
const validScope = (roomId: string, session: string, id: string) => Boolean(roomId && roomId.length <= 200 && /^[0-9a-f]{32}$/.test(session) && TV_FONT_ID.test(id));
function validBytes(data: unknown): data is ArrayBuffer {
  if (!(data instanceof ArrayBuffer) || data.byteLength < 12 || data.byteLength > MAX_SCENE_FONT_BYTES) return false;
  const b = new Uint8Array(data, 0, 4);
  return (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || (b[0] === 0x4f && b[1] === 0x54 && b[2] === 0x54 && b[3] === 0x4f);
}
function openStore(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(SCENE_FONT_CACHE_DB, 1); let settled = false;
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onerror = () => { if (!settled) { settled = true; reject(req.error); } };
    req.onblocked = () => { if (!settled) { settled = true; reject(new Error('Scene font cache unavailable')); } };
    req.onsuccess = () => { if (settled) req.result.close(); else { settled = true; resolve(req.result); } };
  });
}

export async function readCachedSceneFont(factory: IDBFactory, roomId: string, session: string, id: string): Promise<ArrayBuffer | null> {
  if (!validScope(roomId, session, id)) return null;
  let db: IDBDatabase | undefined;
  try {
    db = await openStore(factory);
    const row = await new Promise<Cached | undefined>((resolve, reject) => {
      const tx = db!.transaction(STORE, 'readonly'); const req = tx.objectStore(STORE).get(id); let result: Cached | undefined;
      req.onsuccess = () => { result = req.result as Cached | undefined; };
      tx.oncomplete = () => resolve(result); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
    return row?.id === id && row.roomId === roomId && row.session === session && validBytes(row.data) ? row.data : null;
  } catch { return null; } finally { db?.close(); }
}

/** Atomic bounded replacement: quota and aborted writes keep the previous records. */
export async function writeCachedSceneFont(factory: IDBFactory, roomId: string, session: string, id: string, data: ArrayBuffer, signal?: AbortSignal): Promise<boolean> {
  if (!validScope(roomId, session, id) || !validBytes(data) || signal?.aborted) return false;
  let db: IDBDatabase | undefined;
  try {
    db = await openStore(factory);
    if (signal?.aborted) return false;
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE, 'readwrite'); const store = tx.objectStore(STORE);
      const cancel = () => { try { tx.abort(); } catch { /* already complete */ } };
      const finish = () => signal?.removeEventListener('abort', cancel);
      signal?.addEventListener('abort', cancel, { once: true });
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = req.result as Cached[];
        const candidates = rows.filter(row => row && row.roomId === roomId && row.session === session && row.id !== id && TV_FONT_ID.test(row.id) && validBytes(row.data) && Number.isFinite(row.savedAt))
          .sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id));
        const ids = new Set<string>(); let total = data.byteLength;
        for (const row of candidates) {
          if (ids.size >= MAX_RECORDS - 1 || total + row.data.byteLength > MAX_SCENE_FONT_TOTAL_BYTES) continue;
          ids.add(row.id); total += row.data.byteLength;
        }
        for (const row of rows) if (row && !ids.has(row.id)) store.delete(row.id);
        store.put({ id, roomId, session, savedAt: Date.now(), data } satisfies Cached);
      };
      tx.oncomplete = () => { finish(); resolve(); }; tx.onerror = () => { finish(); reject(tx.error); }; tx.onabort = () => { finish(); reject(tx.error); };
    });
    return true;
  } catch { return false; } finally { db?.close(); }
}
