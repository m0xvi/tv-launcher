import { useEffect, useRef, useState } from 'react';
import { fetchDesignerView, makeDesignerTextSave, makeDesignerAppearanceSave, makeDesignerGuideSave } from '../../lib/designerApi';
import type { DesignerPreviewImages, DesignerPreviewView } from '../../lib/designerSamplePreview';
import { DesignerTextEditor } from './DesignerTextEditor';
import { DesignerAppearanceEditor } from './DesignerAppearanceEditor';
import { DesignerImageEditor } from './DesignerImageEditor';
import { DesignerGuideEditor } from './DesignerGuideEditor';

/** Experimental wiring only: not a route and not mounted by the current app. */
export function DesignerTextWorkspace({ token, onUnauthorized }: { token: string; onUnauthorized?: () => void }) {
  const unauthorizedRef = useRef(onUnauthorized); unauthorizedRef.current = onUnauthorized;
  const unauthorized = () => unauthorizedRef.current?.();
  const [loaded, setLoaded] = useState<{ token: string; view: DesignerPreviewView } | null>(null);
  const [failedToken, setFailedToken] = useState<string | null>(null);
  const [imagesOpened, setImagesOpened] = useState(false);
  const [guideOpened, setGuideOpened] = useState(false);
  const [previewImages, setPreviewImages] = useState<DesignerPreviewImages>({});
  useEffect(() => {
    const controller = new AbortController();
    setLoaded(null); setFailedToken(null); setImagesOpened(false); setGuideOpened(false); setPreviewImages({});
    void fetchDesignerView(token, controller.signal, unauthorized).then(view => {
      if (!controller.signal.aborted) setLoaded({ token, view });
    }).catch(() => { if (!controller.signal.aborted) setFailedToken(token); });
    return () => controller.abort();
  }, [token]);
  // Never render a previous session's hotel while a new session is loading.
  if (failedToken === token) return <div role="alert">Не удалось загрузить настройки дизайнера.</div>;
  if (!loaded || loaded.token !== token) return <div role="status">Загрузка…</div>;
  const listLabels = { amenities: 'удобства', houseRules: 'правила', checkoutChecklist: 'памятка выезда' } as const;
  return <>
    {loaded.view.incompatibleLists?.length ? <p role="alert">Часть старых списков требует проверки администратора и недоступна для редактирования: {loaded.view.incompatibleLists.map(field => listLabels[field]).join(', ')}. Остальные настройки не изменены.</p> : null}
    <DesignerTextEditor view={loaded.view} onSave={makeDesignerTextSave(token, unauthorized)} images={previewImages} />
    <DesignerAppearanceEditor view={loaded.view} onSave={makeDesignerAppearanceSave(token, unauthorized)} images={previewImages} />
    {!guideOpened && <button type="button" onClick={() => setGuideOpened(true)}>Карточки и разделы гида</button>}
    {guideOpened && <DesignerGuideEditor view={loaded.view} onSave={makeDesignerGuideSave(token, unauthorized)} onRead={signal => fetchDesignerView(token, signal, unauthorized)} images={previewImages} />}
    {!imagesOpened && <button type="button" onClick={() => setImagesOpened(true)}>Изображения отеля</button>}
    {imagesOpened && <DesignerImageEditor token={token} onUnauthorized={unauthorized} onPreview={(target, id) => {
      if (target === 'checkout') return;
      setPreviewImages(current => {
        if ((current[target] ?? null) === id) return current;
        const next = { ...current }; if (id) next[target] = id; else delete next[target]; return next;
      });
    }} />}
  </>;
}
