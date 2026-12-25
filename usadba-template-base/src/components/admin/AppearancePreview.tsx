import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Property } from '../../../server/types';
import type { TvAppearance } from '../../../server/tvAppearance';
import { previewMessage } from '../../lib/designPreview';

const PREVIEW_WIDTH = 1280;
const PREVIEW_HEIGHT = 720;

export function AppearancePreview({ property, value }: { property: Property; value: TvAppearance | null }) {
  const container = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0);
  const latest = useRef({ property, value });
  latest.current = { property, value };
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const resize = () => setScale(element.clientWidth / PREVIEW_WIDTH);
    resize();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow || event.data?.type !== 'hotel-tv-design-preview-ready') return;
      frame.current?.contentWindow?.postMessage(previewMessage(latest.current.property, latest.current.value), window.location.origin);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(previewMessage(property, value), window.location.origin);
  }, [property, value]);
  return <section aria-label="Предпросмотр оформления" className="space-y-2">
    <h4 className="font-semibold">Предпросмотр главного экрана</h4>
    <p className="text-xs text-white/70">Вид 1280×720. Размеры обновляются без сохранения. Wi-Fi и погода показаны на примере; ТВ не управляется.</p>
    <div ref={container} className="relative w-full overflow-hidden rounded-md border border-white/20 bg-[#172019]" style={{ aspectRatio: '16 / 9' }}>
      <iframe ref={frame} title="Предпросмотр оформления главного экрана" src="/admin/design-preview" onLoad={() => frame.current?.contentWindow?.postMessage({ type: 'hotel-tv-design-preview-hello' }, window.location.origin)} tabIndex={-1} aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 border-0" style={{ width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT, transform: `scale(${scale})`, transformOrigin: 'top left' }} />
    </div>
  </section>;
}
