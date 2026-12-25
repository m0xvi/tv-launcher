import { useEffect, useState } from 'react';
import { TV_FONT_ID } from '../../server/tvAppearance';
import { tvAuthHeaders } from './api';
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
export function useCustomTvFont(roomId: string, id: string | undefined, previewToken: string | null, enabled: boolean): string | undefined {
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
    void (async () => {
      const data = await fetchSelectedFont(roomId, id, headers, controller.signal);
      if (!active || !data) return;
      const candidate = new window.FontFace(family, data);
      await candidate.load();
      if (!active || controller.signal.aborted) return;
      document.fonts.add(candidate); face = candidate;
      setLoaded({ id, roomId, previewToken, family });
    })().catch(() => { /* Unsupported font or API: keep the existing built-in fallback. */ });
    return () => { active = false; controller.abort(); window.clearTimeout(timer); if (face) document.fonts.delete(face); };
  }, [roomId, id, previewToken, enabled, attempt]);
  return enabled && loaded && loaded.id === id && loaded.roomId === roomId && loaded.previewToken === previewToken ? loaded.family : undefined;
}
