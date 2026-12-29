import { useEffect, useRef, useState } from 'react';
import { BookOpen, Image, LayoutPanelLeft, Type } from 'lucide-react';
import { fetchDesignerView, makeDesignerTextSave, makeDesignerAppearanceSave, makeDesignerGuideSave } from '../../lib/designerApi';
import type { DesignerPreviewImages, DesignerPreviewView } from '../../lib/designerSamplePreview';
import { DesignerTextEditor, type DesignerTextSave } from './DesignerTextEditor';
import { DesignerAppearanceEditor, type DesignerAppearanceSave } from './DesignerAppearanceEditor';
import { DesignerImageEditor } from './DesignerImageEditor';
import { DesignerGuideEditor, type DesignerGuideSave } from './DesignerGuideEditor';
import { DesignerFontEditor } from './DesignerFontEditor';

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
  const [tab, setTab] = useState<'text' | 'appearance' | 'guide' | 'images' | 'fonts'>('text');
  const [imagesOpened, setImagesOpened] = useState(false);
  const [guideOpened, setGuideOpened] = useState(false);
  const [fontsOpened, setFontsOpened] = useState(false);
  const [previewImages, setPreviewImages] = useState<DesignerPreviewImages>({});
  useEffect(() => {
    const controller = new AbortController();
    setLoaded(null); setFailedToken(null); setTab('text'); setImagesOpened(false); setGuideOpened(false); setFontsOpened(false); setPreviewImages({});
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
  const selectTab = (next: 'text' | 'appearance' | 'guide' | 'images' | 'fonts') => {
    if (next === 'guide') setGuideOpened(true);
    if (next === 'images') setImagesOpened(true);
    if (next === 'fonts') setFontsOpened(true);
    setTab(next);
    // Re-measure scaled previews when a previously hidden panel becomes visible.
    window.requestAnimationFrame(() => window.dispatchEvent(new window.Event('resize')));
  };
  return <div className="designer-workspace">
    <div className="designer-workspace-title"><div><span className="designer-eyebrow">ОФОРМЛЕНИЕ ОБЪЕКТА</span><h1>Кабинет дизайнера</h1><p>Настройте экран отеля и проверьте изменения в предпросмотре.</p></div><div className="designer-property"><span>ВАШ ОБЪЕКТ</span><strong>{loaded.view.name}</strong></div></div>
    {loaded.view.incompatibleLists?.length ? <p className="designer-notice" role="alert">Часть старых списков требует проверки администратора и недоступна для редактирования: {loaded.view.incompatibleLists.map(field => listLabels[field]).join(', ')}. Остальные настройки не изменены.</p> : null}
    <nav className="designer-tabs" aria-label="Разделы кабинета">
      <button type="button" aria-pressed={tab === 'text'} onClick={() => selectTab('text')}><Type size={17} />Тексты</button>
      <button type="button" aria-pressed={tab === 'appearance'} onClick={() => selectTab('appearance')}><LayoutPanelLeft size={17} />Оформление</button>
      <button type="button" aria-pressed={tab === 'guide'} onClick={() => selectTab('guide')}><BookOpen size={17} />Карточки и разделы гида</button>
      <button type="button" aria-pressed={tab === 'fonts'} onClick={() => selectTab('fonts')}><Type size={17} />Шрифты</button>
      <button type="button" aria-pressed={tab === 'images'} onClick={() => selectTab('images')}><Image size={17} />Изображения отеля</button>
    </nav>
    <div className="designer-panel" hidden={tab !== 'text'}><DesignerTextEditor view={loaded.view} onSave={saveText} images={previewImages} /></div>
    <div className="designer-panel" hidden={tab !== 'appearance'}><DesignerAppearanceEditor view={loaded.view} onSave={saveAppearance} images={previewImages} /></div>
    <div className="designer-panel" hidden={tab !== 'guide'}>{guideOpened && <DesignerGuideEditor view={loaded.view} onSave={saveGuide} onRead={signal => fetchDesignerView(token, signal, unauthorized)} images={previewImages} />}</div>
    <div className="designer-panel" hidden={tab !== 'fonts'}>{fontsOpened && <DesignerFontEditor token={token} view={loaded.view} onUnauthorized={unauthorized} />}</div>
    <div className="designer-panel" hidden={tab !== 'images'}>{imagesOpened && <DesignerImageEditor token={token} onUnauthorized={unauthorized} onPreview={(target, id) => {
      if (target === 'checkout') return;
      setPreviewImages(current => {
        if ((current[target] ?? null) === id) return current;
        const next = { ...current }; if (id) next[target] = id; else delete next[target]; return next;
      });
    }} />}</div>
  </div>;
}
