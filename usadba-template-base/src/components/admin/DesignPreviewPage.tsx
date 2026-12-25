import { useEffect, useState } from 'react';
import type { TvPayload } from '../../../server/types';
import { makeDesignPayload } from '../../lib/designPreview';
import { TvDisplay } from '../tv/TvDisplay';

/** Isolated sample screen: no room/device token, no network subscriptions, no writes. */
export function DesignPreviewPage() {
  const [payload, setPayload] = useState<TvPayload | null>(null);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent || window.parent === window) return;
      if (event.data?.type === 'hotel-tv-design-preview-hello') {
        window.parent.postMessage({ type: 'hotel-tv-design-preview-ready' }, window.location.origin);
        return;
      }
      const next = makeDesignPayload(event.data);
      if (next) setPayload(next);
    };
    window.addEventListener('message', receive);
    if (window.parent !== window) window.parent.postMessage({ type: 'hotel-tv-design-preview-ready' }, window.location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => {
    if (payload && window.parent !== window) window.parent.postMessage({ type: 'hotel-tv-design-preview-updated' }, window.location.origin);
  }, [payload]);
  return payload ? <TvDisplay designPreview={payload} /> : <div className="h-screen bg-[#172019]" />;
}
