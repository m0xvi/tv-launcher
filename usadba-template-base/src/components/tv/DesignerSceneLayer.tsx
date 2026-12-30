import { useEffect, useMemo, useState } from 'react';
import { parseDesignerScene, type DesignerScene } from '../../../server/designerScene';

/** Static, non-interactive layer. `loadFont` must use room-authorized delivery;
 * no credential is put in a URL. */
export function DesignerSceneLayer({ input, loadFont, imageUrls }: { input: unknown; loadFont?: (id: string, signal: AbortSignal) => Promise<ArrayBuffer | null>; imageUrls?: Readonly<Record<string, string>> }) {
  const scene = useMemo<DesignerScene | null>(() => {
    try { return parseDesignerScene(input); } catch { return null; }
  }, [input]);
  const ids = useMemo(() => [...new Set(scene?.elements.map(element => element.fontId).filter((id): id is string => Boolean(id)) ?? [])].sort().join(','), [scene]);
  const [installed, setInstalled] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ids || !loadFont) return;
    const online = () => setAttempt(value => value + 1);
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [ids, loadFont]);
  useEffect(() => {
    setInstalled([]);
    if (!ids || !loadFont || typeof window.FontFace !== 'function' || !document.fonts?.add) return;
    const controller = new AbortController(); let active = true; const faces: FontFace[] = [];
    void Promise.all(ids.split(',').map(async id => {
      try {
        const bytes = await loadFont(id, controller.signal);
        if (!bytes || bytes.byteLength < 12 || bytes.byteLength > 8 * 1024 * 1024) return;
        const font = new window.FontFace(`HotelSceneFont-${id}`, bytes); await font.load();
        if (!active || controller.signal.aborted) return;
        document.fonts.add(font); faces.push(font); setInstalled(current => [...current, id]);
      } catch { /* Keep the built-in fallback when offline or invalid. */ }
    }));
    return () => { active = false; controller.abort(); for (const face of faces) document.fonts.delete(face); };
  }, [ids, loadFont, attempt]);
  if (!scene) return null;
  return <div aria-hidden="true" data-testid="designer-scene-layer" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
    {scene.elements.filter(element => element.visible).map(element => <div key={element.id} data-scene-element={element.id} style={{
      position: 'absolute', overflow: 'hidden', left: `${element.x}%`, top: `${element.y}%`, width: `${element.width}%`, height: `${element.height}%`,
      zIndex: element.z, backgroundColor: element.background || 'transparent', color: element.color || '#ffffff',
      fontFamily: element.fontId && installed.includes(element.fontId) ? `"HotelSceneFont-${element.fontId}", sans-serif` : 'sans-serif',
      fontSize: element.fontSize ? `${element.fontSize / 12.8}vw` : undefined,
    }}>
      {element.imageId && <img alt="" src={imageUrls?.[element.imageId] ?? `/api/media/${element.imageId}`} draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />}
      {element.kind === 'text' && <span style={{ position: 'relative', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{element.text}</span>}
    </div>)}
  </div>;
}
