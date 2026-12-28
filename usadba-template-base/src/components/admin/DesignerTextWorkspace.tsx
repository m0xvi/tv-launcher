import { useEffect, useState } from 'react';
import { fetchDesignerView, makeDesignerTextSave, makeDesignerAppearanceSave } from '../../lib/designerApi';
import type { DesignerPreviewView } from '../../lib/designerSamplePreview';
import { DesignerTextEditor } from './DesignerTextEditor';
import { DesignerAppearanceEditor } from './DesignerAppearanceEditor';
import { DesignerImageEditor } from './DesignerImageEditor';

/** Experimental wiring only: not a route and not mounted by the current app. */
export function DesignerTextWorkspace({ token }: { token: string }) {
  const [loaded, setLoaded] = useState<{ token: string; view: DesignerPreviewView } | null>(null);
  const [failedToken, setFailedToken] = useState<string | null>(null);
  const [imagesOpened, setImagesOpened] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoaded(null); setFailedToken(null); setImagesOpened(false);
    void fetchDesignerView(token, controller.signal).then(view => {
      if (!controller.signal.aborted) setLoaded({ token, view });
    }).catch(() => { if (!controller.signal.aborted) setFailedToken(token); });
    return () => controller.abort();
  }, [token]);
  // Never render a previous session's hotel while a new session is loading.
  if (failedToken === token) return <div role="alert">Не удалось загрузить настройки дизайнера.</div>;
  if (!loaded || loaded.token !== token) return <div role="status">Загрузка…</div>;
  return <>
    <DesignerTextEditor view={loaded.view} onSave={makeDesignerTextSave(token)} />
    <DesignerAppearanceEditor view={loaded.view} onSave={makeDesignerAppearanceSave(token)} />
    {!imagesOpened && <button type="button" onClick={() => setImagesOpened(true)}>Изображения отеля</button>}
    {imagesOpened && <DesignerImageEditor token={token} />}
  </>;
}
