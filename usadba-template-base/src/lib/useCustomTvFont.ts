import { useEffect, useState } from 'react';
import { TV_FONT_ID } from '../../server/tvAppearance';
import { getDeviceToken, getFontCacheSession, tvAuthHeaders } from './api';
import { readCachedTvFont, writeCachedTvFont, type FontSlot } from './offlineTvFont';
import { readFontResponse } from './fontBytes';

type LoadedFont = { id: string; roomId: string; previewToken: string | null; family: string };

async function fetchSelectedFont(roomId: string, id: string, headers: Record<string, string>, signal: AbortSignal): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(`/api/tv/${encodeURIComponent(roomId)}/fonts/${id}`, {
      headers, signal, credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    });
    return await readFontResponse(response, signal);
  } catch { return null; }
}

/** Load one selected font only for this room; fall back silently if unsupported, offline or rejected. */
export function useCustomTvFont(roomId: string, id: string | undefined, previewToken: string | null, enabled: boolean, slot: FontSlot = 'body'): string | undefined {
  const [loaded, setLoaded] = useState<LoadedFont | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || !id) return;
    const online = () => setAttempt(n => n + 1);
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [enabled, id]);
  useEffect(() => {
    setLoaded(null);
    if (!enabled || !roomId || !id || !TV_FONT_ID.test(id) || typeof window.FontFace !== 'function' || !document.fonts?.add) return;
    const headers = tvAuthHeaders(roomId, previewToken);
    if (!headers['X-Device-Token'] && !headers['X-Preview-Token']) return;
    const controller = new AbortController();
    let active = true; let face: FontFace | undefined;
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    const family = `HotelFont-${id}`;
    const deviceToken = headers['X-Device-Token'];
    let factory: IDBFactory | undefined;
    let session: string | null = null;
    if (!previewToken && deviceToken) {
      try { factory = window.indexedDB || undefined; if (factory) session = getFontCacheSession(roomId); } catch { /* Optional storage. */ }
    }
    const sameSession = () => !deviceToken || getDeviceToken(roomId) === deviceToken;
    const cacheStillMatches = () => Boolean(session && sameSession() && getFontCacheSession(roomId) === session);
    async function install(data: ArrayBuffer, fromCache = false): Promise<boolean> {
      try {
        const candidate = new window.FontFace(family, data);
        await candidate.load();
        if (!active || controller.signal.aborted || !sameSession() || (fromCache && !cacheStillMatches())) return false;
        document.fonts.add(candidate); face = candidate;
        setLoaded({ id: id!, roomId, previewToken, family });
        return true;
      } catch { return false; }
    }
    void (async () => {
      if (factory && session) {
        // An unavailable IndexedDB must not block the ordinary network path indefinitely.
        const cached = await new Promise<ArrayBuffer | null>(resolve => {
          const timeout = window.setTimeout(() => resolve(null), 600);
          void readCachedTvFont(factory!, roomId, session!, id).then(value => { window.clearTimeout(timeout); resolve(value); });
        });
        if (!active || controller.signal.aborted || !sameSession()) return;
        if (cached && cacheStillMatches() && await install(cached, true)) return;
      }
      const data = await fetchSelectedFont(roomId, id, headers, controller.signal);
      if (!active || !data || !sameSession()) return;
      if (await install(data) && factory && session && cacheStillMatches()) {
        // Cache only a successfully parsed, authorized font. Storage is optional and bounded.
        void writeCachedTvFont(factory, slot, roomId, session, id, data, controller.signal);
      }
    })().catch(() => { /* Unsupported font or API: keep the existing built-in fallback. */ });
    return () => { active = false; controller.abort(); window.clearTimeout(timer); if (face) document.fonts.delete(face); };
  }, [roomId, id, previewToken, enabled, attempt, slot]);
  return enabled && loaded && loaded.id === id && loaded.roomId === roomId && loaded.previewToken === previewToken ? loaded.family : undefined;
}
