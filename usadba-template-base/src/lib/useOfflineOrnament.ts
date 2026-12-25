import { useEffect, useState } from 'react';
import { fetchPublicOrnament, readCachedOrnament, writeCachedOrnament } from './offlineOrnament';

/** Browser storage is optional: failure always leaves the normal network/built-in fallback. */
export function useOfflineOrnament(id: string | undefined, enabled: boolean): string | undefined {
  const [cached, setCached] = useState<{ id: string; url: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const online = () => setAttempt(value => value + 1);
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !id || !/^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(id) || !window.URL.createObjectURL) return;
    let factory: IDBFactory;
    try { factory = window.indexedDB; if (!factory) return; } catch { return; }
    setCached(null);
    let active = true;
    let objectUrl: string | undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    void (async () => {
      let blob = await readCachedOrnament(factory, id);
      if (!active) return;
      if (!blob) {
        blob = await fetchPublicOrnament(id, controller.signal);
        if (!blob || !active) return;
        await writeCachedOrnament(factory, id, blob, controller.signal);
        if (!active) return;
      }
      objectUrl = window.URL.createObjectURL(blob);
      setCached({ id, url: objectUrl });
    })().catch(() => { /* Storage and object URLs are optional. */ });
    return () => { active = false; controller.abort(); window.clearTimeout(timer); if (objectUrl && window.URL.revokeObjectURL) window.URL.revokeObjectURL(objectUrl); };
  }, [id, enabled, attempt]);
  return enabled && cached && cached.id === id ? cached.url : undefined;
}
