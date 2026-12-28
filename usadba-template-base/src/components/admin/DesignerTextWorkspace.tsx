import { useEffect, useRef, useState } from 'react';
import { fetchDesignerView, makeDesignerTextSave, makeDesignerAppearanceSave, makeDesignerGuideSave } from '../../lib/designerApi';
import type { DesignerPreviewImages, DesignerPreviewView } from '../../lib/designerSamplePreview';
import { DesignerTextEditor, type DesignerTextSave } from './DesignerTextEditor';
import { DesignerAppearanceEditor, type DesignerAppearanceSave } from './DesignerAppearanceEditor';
import { DesignerImageEditor } from './DesignerImageEditor';
import { DesignerGuideEditor, type DesignerGuideSave } from './DesignerGuideEditor';

// Only publish the fields that this save actually committed. A full returned
// snapshot can be older than a concurrent save in another editor.
const SAVED_FIELDS = ['name', 'subtitle', 'defaultWelcomeNote', 'tvAppearance', 'guestGuide', 'customGuide'] as const;
function mergeSavedFields(current: DesignerPreviewView, saved: DesignerPreviewView, patch: object): DesignerPreviewView {
  const result = { ...current };
  for (const field of SAVED_FIELDS) if (Object.hasOwn(patch, field) && Object.hasOwn(saved, field)) Object.assign(result, { [field]: saved[field] });
  return result;
}

/** Experimental wiring only: not a route and not mounted by the current app. */
export function DesignerTextWorkspace({ token, onUnauthorized }: { token: string; onUnauthorized?: () => void }) {
  const unauthorizedRef = useRef(onUnauthorized); unauthorizedRef.current = onUnauthorized;
  const unauthorized = () => unauthorizedRef.current?.();
  const alive = useRef(false);
  const session = useRef({ token, version: 0 });
  if (session.current.token !== token) session.current = { token, version: session.current.version + 1 };
  const version = session.current.version;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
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
  const publish = (propertyId: string, patch: object, view: DesignerPreviewView) => {
    if (!alive.current || session.current.token !== token || session.current.version !== version || view.id !== propertyId) return;
    setLoaded(current => {
      if (!current || current.token !== token || current.view.id !== propertyId || session.current.version !== version) return current;
      return { ...current, view: mergeSavedFields(current.view, view, patch) };
    });
  };
  const saveText: DesignerTextSave = async (propertyId, patch, expected) => {
    const result = await makeDesignerTextSave(token, unauthorized)(propertyId, patch, expected);
    publish(propertyId, patch, result.view); return result;
  };
  const saveAppearance: DesignerAppearanceSave = async (propertyId, patch, expected) => {
    const result = await makeDesignerAppearanceSave(token, unauthorized)(propertyId, patch, expected);
    publish(propertyId, patch, result.view); return result;
  };
  const saveGuide: DesignerGuideSave = async (propertyId, patch, expected) => {
    const result = await makeDesignerGuideSave(token, unauthorized)(propertyId, patch, expected);
    publish(propertyId, patch, result.view); return result;
  };
  return <>
    {loaded.view.incompatibleLists?.length ? <p role="alert">Часть старых списков требует проверки администратора и недоступна для редактирования: {loaded.view.incompatibleLists.map(field => listLabels[field]).join(', ')}. Остальные настройки не изменены.</p> : null}
    <DesignerTextEditor view={loaded.view} onSave={saveText} images={previewImages} />
    <DesignerAppearanceEditor view={loaded.view} onSave={saveAppearance} images={previewImages} />
    {!guideOpened && <button type="button" onClick={() => setGuideOpened(true)}>Карточки и разделы гида</button>}
    {guideOpened && <DesignerGuideEditor view={loaded.view} onSave={saveGuide} onRead={signal => fetchDesignerView(token, signal, unauthorized)} images={previewImages} />}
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
