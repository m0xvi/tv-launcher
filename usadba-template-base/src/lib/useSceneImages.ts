import { useEffect, useMemo, useState } from 'react';
import { parseDesignerScene } from '../../server/designerScene';
import type { PublishedScenes } from '../../server/designerPublishedScenes';
import { getDeviceToken, getFontCacheSession } from './api';
import { fetchSceneImage, MAX_SCENE_IMAGES, readCachedSceneImage, writeCachedSceneImage } from './offlineSceneImage';

const EMPTY: Readonly<Record<string, string>> = {};
/** Prefetch a bounded set from all published screens so cached screens can open offline. */
export function useSceneImages(scenes: PublishedScenes | undefined, roomId: string, enabled: boolean): Readonly<Record<string, string>> {
  const ids = useMemo(() => {
    const found = new Set<string>();
    if (scenes && typeof scenes === 'object' && !Array.isArray(scenes)) for (const key of ['home', 'story', 'guide', 'guide-detail', 'apps'] as const) {
      const raw = scenes[key]; if (!raw) continue;
      try { for (const element of parseDesignerScene(raw).elements) if (element.visible && element.imageId) found.add(element.imageId); } catch { /* Ignore invalid cached scenes. */ }
    }
    return [...found].sort().slice(0, MAX_SCENE_IMAGES).join(',');
  }, [scenes]);
  const [saved, setSaved] = useState<{ scope: string; urls: Record<string, string> }>({ scope: '', urls: {} });
  const [attempt, setAttempt] = useState(0);
  const device = enabled ? getDeviceToken(roomId) : null;
  const session = device ? getFontCacheSession(roomId) : null;
  const scope = device && session ? `${roomId}\0${session}` : '';
  useEffect(() => {
    if (!enabled || !ids) return;
    const online = () => setAttempt(value => value + 1);
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [enabled, ids]);
  useEffect(() => {
    setSaved({ scope: '', urls: {} });
    if (!enabled || !roomId || !device || !session || !ids || typeof window.URL.createObjectURL !== 'function') return;
    let factory: IDBFactory;
    try { factory = window.indexedDB; if (!factory) return; } catch { return; }
    let active = true; const controller = new AbortController(); const objectUrls: string[] = [];
    const sameScope = () => active && !controller.signal.aborted && getDeviceToken(roomId) === device && getFontCacheSession(roomId) === session;
    const pending = ids.split(',');
    const worker = async () => {
      while (pending.length && sameScope()) {
        const id = pending.shift()!;
        let blob = await new Promise<Blob | null>(resolve => {
          const timeout = window.setTimeout(() => resolve(null), 600);
          void readCachedSceneImage(factory, roomId, session, id).then(value => { window.clearTimeout(timeout); resolve(value); });
        });
        if (!sameScope()) return;
        if (!blob) {
          const request = new AbortController(); const abort = () => request.abort();
          controller.signal.addEventListener('abort', abort, { once: true });
          const timeout = window.setTimeout(abort, 10_000);
          try { blob = await fetchSceneImage(id, request.signal); }
          finally { window.clearTimeout(timeout); controller.signal.removeEventListener('abort', abort); }
          if (!blob || !sameScope()) continue;
          void writeCachedSceneImage(factory, roomId, session, id, blob, controller.signal);
        }
        if (!sameScope()) return;
        const url = window.URL.createObjectURL(blob); objectUrls.push(url);
        if (!sameScope()) return;
        setSaved(previous => ({ scope, urls: { ...(previous.scope === scope ? previous.urls : {}), [id]: url } }));
      }
    };
    void Promise.all(Array.from({ length: Math.min(3, pending.length) }, () => worker())).catch(() => { /* Normal network image remains the fallback. */ });
    return () => { active = false; controller.abort(); if (typeof window.URL.revokeObjectURL === 'function') for (const url of objectUrls) window.URL.revokeObjectURL(url); };
  }, [enabled, roomId, device, session, scope, ids, attempt]);
  return enabled && scope && saved.scope === scope ? saved.urls : EMPTY;
}
