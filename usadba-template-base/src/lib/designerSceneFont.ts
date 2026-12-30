import { TV_FONT_ID } from '../../server/tvAppearance';
import { getDeviceToken, getFontCacheSession, tvAuthHeaders } from './api';
import { readCachedTvFont } from './offlineTvFont';
import { readFontResponse } from './fontBytes';

/** Room-scoped loading for scene fonts. Existing selected-font cache may be used
 * offline; scene-only fonts fall back to a built-in family when unavailable. */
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
      const cached = await new Promise<ArrayBuffer | null>(resolve => {
        const timer = window.setTimeout(() => resolve(null), 600);
        void readCachedTvFont(factory!, roomId, session!, id).then(value => { window.clearTimeout(timer); resolve(value); });
      });
      if (signal.aborted || !sameDevice()) return null;
      if (cached && getFontCacheSession(roomId) === session) return cached;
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
      return !signal.aborted && sameDevice() ? bytes : null;
    } catch { return null; }
    finally { window.clearTimeout(timeout); signal.removeEventListener('abort', abort); }
  };
}
