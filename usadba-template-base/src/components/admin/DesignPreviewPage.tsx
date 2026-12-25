import { useEffect, useState } from 'react';
import type { TvPayload } from '../../../server/types';
import { designPreviewScreen, makeDesignPayload, type DesignPreviewScreen } from '../../lib/designPreview';
import { TvDisplay } from '../tv/TvDisplay';

/** Isolated sample screen: no room/device token, no network subscriptions, no writes. */
export function DesignPreviewPage() {
  const [preview, setPreview] = useState<{ payload: TvPayload; screen: DesignPreviewScreen } | null>(null);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent || window.parent === window) return;
      if (event.data?.type === 'hotel-tv-design-preview-hello') {
        window.parent.postMessage({ type: 'hotel-tv-design-preview-ready' }, window.location.origin);
        return;
      }
      const next = makeDesignPayload(event.data);
      const screen = designPreviewScreen(event.data?.screen);
      if (next && screen) setPreview({ payload: next, screen });
    };
    window.addEventListener('message', receive);
    if (window.parent !== window) window.parent.postMessage({ type: 'hotel-tv-design-preview-ready' }, window.location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => {
    if (preview && window.parent !== window) window.parent.postMessage({ type: 'hotel-tv-design-preview-updated' }, window.location.origin);
  }, [preview]);
  return preview ? <TvDisplay key={preview.screen} designPreview={preview.payload} designPreviewScreen={preview.screen} /> : <div className="h-screen bg-[#172019]" />;
}
