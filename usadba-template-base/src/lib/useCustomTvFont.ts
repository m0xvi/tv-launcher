import { useEffect, useState } from 'react';
import { TV_FONT_ID } from '../../server/tvAppearance';
import { tvAuthHeaders } from './api';

// Matches the server's current sanitized-output limit; never cache credentials or font bytes here.
const MAX_FONT_BYTES = 8 * 1024 * 1024;
type LoadedFont = { id: string; roomId: string; previewToken: string | null; family: string };

async function fetchSelectedFont(roomId: string, id: string, headers: Record<string, string>, signal: AbortSignal): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(`/api/tv/${encodeURIComponent(roomId)}/fonts/${id}`, {
      headers, signal, credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    });
    if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
    const type = response.headers.get('content-type');
    if (type !== 'font/ttf' && type !== 'font/otf') { await response.body.cancel(); return null; }
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > MAX_FONT_BYTES)) { await response.body.cancel(); return null; }
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_FONT_BYTES || signal.aborted) { await reader.cancel(); return null; }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    if (total < 12) return null;
    const out = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    const signature = [...out.subarray(0, 4)].map(n => n.toString(16).padStart(2, '0')).join('');
    if ((type === 'font/ttf' && signature !== '00010000') || (type === 'font/otf' && signature !== '4f54544f')) return null;
    return out.buffer;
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
