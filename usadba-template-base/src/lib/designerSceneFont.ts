import { TV_FONT_ID } from '../../server/tvAppearance';
import { getDeviceToken, getFontCacheSession, tvAuthHeaders } from './api';
import { readCachedTvFont } from './offlineTvFont';
import { readCachedSceneFont, writeCachedSceneFont } from './offlineSceneFont';
import { readFontResponse } from './fontBytes';

async function fontParses(id: string, bytes: ArrayBuffer): Promise<boolean> {
  if (typeof window.FontFace !== 'function') return false;
  let timer = 0;
  try {
    const face = new window.FontFace(`HotelSceneCheck-${id}`, bytes);
    return await Promise.race([face.load().then(() => true, () => false), new Promise<boolean>(resolve => { timer = window.setTimeout(() => resolve(false), 2000); })]);
  } catch { return false; }
  finally { if (timer) window.clearTimeout(timer); }
}

/** Room-scoped loading for scene fonts with an optional, bounded offline cache. */
export function createSceneFontLoader(roomId: string, previewToken: string | null) {
  return async (id: string, signal: AbortSignal): Promise<ArrayBuffer | null> => {
    if (!roomId || !TV_FONT_ID.test(id) || signal.aborted) return null;
    const headers = tvAuthHeaders(roomId, previewToken);
    const device = headers['X-Device-Token'];
    if (!device && !headers['X-Preview-Token']) return null;
    const sameDevice = () => !device || getDeviceToken(roomId) === device;
    let session: string | null = null; let factory: IDBFactory | undefined;
    if (device && !previewToken) {
      try { factory = window.indexedDB || undefined; session = factory ? getFontCacheSession(roomId) : null; } catch { /* Storage is optional. */ }
    }
    if (factory && session) {
      const cached = await new Promise<Array<ArrayBuffer | null>>(resolve => {
        const timer = window.setTimeout(() => resolve([]), 600);
        void Promise.all([readCachedSceneFont(factory!, roomId, session!, id), readCachedTvFont(factory!, roomId, session!, id)]).then(values => { window.clearTimeout(timer); resolve(values); });
      });
      for (const bytes of cached) {
        if (signal.aborted || !sameDevice() || getFontCacheSession(roomId) !== session) return null;
        if (bytes && await fontParses(id, bytes) && !signal.aborted && sameDevice() && getFontCacheSession(roomId) === session) return bytes;
      }
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timeout = window.setTimeout(abort, 10_000);
    try {
      if (signal.aborted) return null;
      const response = await fetch(`/api/tv/${encodeURIComponent(roomId)}/fonts/${id}`, {
        headers, signal: controller.signal, credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
      });
      const bytes = await readFontResponse(response, controller.signal);
      if (!bytes || signal.aborted || !sameDevice()) return null;
      if (factory && session && getFontCacheSession(roomId) === session) {
        const cacheFactory = factory; const cacheSession = session;
        // A server-sanitized font is cached only after the browser accepts it.
        void (async () => {
          if (await fontParses(id, bytes) && !signal.aborted && sameDevice() && getFontCacheSession(roomId) === cacheSession) {
            await writeCachedSceneFont(cacheFactory, roomId, cacheSession, id, bytes, signal);
          }
        })().catch(() => {});
      }
      return bytes;
    } catch { return null; }
    finally { window.clearTimeout(timeout); signal.removeEventListener('abort', abort); }
  };
}
