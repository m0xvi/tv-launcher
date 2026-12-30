import { useCallback, useEffect, useRef, useState } from 'react';
import { parseDesignerScene } from '../../../server/designerScene';
import type { PublishedScenes, SceneChanges } from '../../../server/designerPublishedScenes';
import type { DraftTemplate } from '../../../server/designerDraftTemplates';
import type { DesignerPreviewImages, DesignerPreviewView } from '../../lib/designerSamplePreview';
import { designerDraftApi } from '../../lib/designerDraftApi';
import { DesignerSamplePreview } from './DesignerSamplePreview';
import { DesignerAppearanceEditor, type DesignerAppearanceSave } from './DesignerAppearanceEditor';
import { DesignerGuideEditor, type DesignerGuideSave } from './DesignerGuideEditor';
import { DesignerDraftVisualPanel } from './DesignerDraftVisualPanel';
import { readFontResponse } from '../../lib/fontBytes';
import { tvBodyFont, tvDisplayFontFallback } from '../../lib/tvAppearanceControls';

type Form = { name: string; hotel: string; subtitle: string; welcome: string };
const formFor = (view: DesignerPreviewView, draft?: DraftTemplate): Form => ({
  name: draft?.name ?? '', hotel: draft?.content.name ?? view.name,
  subtitle: draft?.content.subtitle ?? view.subtitle, welcome: draft?.content.defaultWelcomeNote ?? view.defaultWelcomeNote,
});
const status: Record<DraftTemplate['status'], string> = { draft: 'Черновик', submitted: 'На рассмотрении', approved: 'Одобрен', rejected: 'Отклонён' };
function Preview({ view, token, selection, images }: { view: DesignerPreviewView; token: string; selection: { body: string | null; display: string | null }; images: DesignerPreviewImages }) {
  const container = useRef<HTMLDivElement>(null); const [scale, setScale] = useState(0);
  const [loaded, setLoaded] = useState<string[]>([]); const [fontError, setFontError] = useState(false);
  const ids = [...new Set([selection.body, selection.display].filter((id): id is string => Boolean(id)))].sort().join(',');
  useEffect(() => {
    const controller = new AbortController(); let active = true; const faces: FontFace[] = [];
    setLoaded([]); setFontError(false);
    if (ids && (typeof window.FontFace !== 'function' || !document.fonts?.add)) setFontError(true);
    else if (ids) void Promise.all(ids.split(',').map(async id => {
      try {
        const response = await fetch(`/api/designer/fonts/${id}`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
        const bytes = await readFontResponse(response, controller.signal); if (!bytes) throw new Error();
        const face = new window.FontFace(`DraftFont-${id}`, bytes); await face.load();
        if (!active || controller.signal.aborted) return;
        document.fonts.add(face); faces.push(face); setLoaded(current => [...current, id]);
      } catch { if (active && !controller.signal.aborted) setFontError(true); }
    }));
    return () => { active = false; controller.abort(); for (const face of faces) document.fonts.delete(face); };
  }, [ids, token]);
  useEffect(() => {
    const node = container.current?.querySelector<HTMLElement>('.usadba-tv'); if (!node) return;
    const body = selection.body && loaded.includes(selection.body) ? `"DraftFont-${selection.body}", ` : '';
    const display = selection.display && loaded.includes(selection.display) ? `"DraftFont-${selection.display}", ` : '';
    node.style.fontFamily = body + tvBodyFont(view.tvAppearance);
    if (display) { node.dataset.customDisplay = 'true'; node.style.setProperty('--tv-custom-display-font', display + tvDisplayFontFallback(view.tvAppearance, view.fontTheme)); }
    else { delete node.dataset.customDisplay; node.style.removeProperty('--tv-custom-display-font'); }
  }, [view, selection.body, selection.display, loaded]);
  useEffect(() => {
    const element = container.current; if (!element) return;
    const resize = () => setScale(element.clientWidth / 1280); resize();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }
    const observer = new ResizeObserver(resize); observer.observe(element); return () => observer.disconnect();
  }, []);
  return <>{fontError && <p role="status">Шрифт не удалось показать в образце; используется запасной.</p>}<div ref={container} className="designer-preview-frame" aria-label="Образец главного экрана" style={{ height: `${scale * 720}px` }}><div className="designer-preview-canvas" style={{ transform: `scale(${scale})` }}><DesignerSamplePreview view={view} draft={view.tvAppearance ?? null} screen="home" images={images} /></div></div></>;
}

/** Candidate draft-only text workflow. Does not mount or call any live-writing endpoint. */
export function DesignerDraftTextWorkspace({ token, view, onUnauthorized }: { token: string; view: DesignerPreviewView; onUnauthorized?: () => void }) {
  return <Workspace key={`${view.id}:${token}`} token={token} view={view} onUnauthorized={onUnauthorized} />;
}
function Workspace({ token, view, onUnauthorized }: { token: string; view: DesignerPreviewView; onUnauthorized?: () => void }) {
  const [items, setItems] = useState<DraftTemplate[]>([]); const [current, setCurrent] = useState<DraftTemplate | null>(null);
  const [form, setForm] = useState<Form>(() => formFor(view)); const [baseline, setBaseline] = useState<Form>(() => formFor(view));
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');
  const [section, setSection] = useState<'content' | 'appearance' | 'guide' | 'scenes'>('content'); const [appearanceDirty, setAppearanceDirty] = useState(false); const [guideDirty, setGuideDirty] = useState(false); const [sceneDirty, setSceneDirty] = useState(false);
  const [publishedScenes, setPublishedScenes] = useState<PublishedScenes>({}); const [scenesReady, setScenesReady] = useState(false);
  const [fonts, setFonts] = useState<Array<{ id: string; name: string | null }>>([]);
  const [liveFonts, setLiveFonts] = useState<{ body: string | null; display: string | null }>({ body: null, display: null });
  const [fontDraft, setFontDraft] = useState<DraftTemplate['visual']['fonts']>({});
  const [imageDraft, setImageDraft] = useState<DraftTemplate['visual']['images']>({});
  const [imageLists, setImageLists] = useState<Record<'logo' | 'background' | 'ornament', string[]>>({ logo: [], background: [], ornament: [] });
  const [liveImages, setLiveImages] = useState<DesignerPreviewImages>({});
  const alive = useRef(true); const lock = useRef(false); const controller = useRef<AbortController | null>(null);
  const formChanged = JSON.stringify(form) !== JSON.stringify(baseline);
  const fontChanged = JSON.stringify(fontDraft) !== JSON.stringify(current?.visual.fonts ?? {});
  const imageChanged = JSON.stringify(imageDraft) !== JSON.stringify(current?.visual.images ?? {});
  const changed = formChanged || fontChanged || imageChanged || appearanceDirty || guideDirty || sceneDirty;
  const valid = Boolean(form.name.trim() && form.hotel.trim()) && form.name.length <= 120 && form.hotel.length <= 120 && form.subtitle.length <= 200 && form.welcome.length <= 4000;
  useEffect(() => {
    alive.current = true; const c = new AbortController(); controller.current = c;
    const api = designerDraftApi(token, c.signal, onUnauthorized);
    void fetchFonts(c.signal);
    void fetchScenes(c.signal);
    void api.list().then(drafts => {
      if (!alive.current || c.signal.aborted) return;
      if (drafts.some(d => d.propertyId !== view.id)) throw new Error('Unexpected scope');
      setItems(drafts); setLoading(false);
    }).catch(() => { if (alive.current && !c.signal.aborted) { setNotice('Не удалось загрузить шаблоны. Перезагрузите кабинет и проверьте соединение.'); setLoading(false); } });
    return () => { alive.current = false; c.abort(); controller.current = null; };
  }, [token, view.id]);
  async function fetchScenes(signal: AbortSignal) {
    try {
      const response = await fetch('/api/designer/published-scenes', { headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
      if (response.status === 401 && !signal.aborted) onUnauthorized?.();
      if (!response.ok) throw new Error();
      const data = await response.json() as { enabled?: unknown; scenes?: unknown };
      if (typeof data?.enabled !== 'boolean' || !data.scenes || typeof data.scenes !== 'object' || Array.isArray(data.scenes)) throw new Error();
      const raw = data.scenes as Record<string, unknown>; const result: PublishedScenes = {};
      const screens = ['home', 'story', 'guide', 'guide-detail', 'apps'] as const;
      if (Object.keys(raw).some(key => !screens.includes(key as typeof screens[number]))) throw new Error();
      for (const key of screens) if (Object.hasOwn(raw, key)) result[key] = parseDesignerScene(raw[key]);
      if (alive.current && !signal.aborted) { setPublishedScenes(result); setScenesReady(data.enabled); }
    } catch { if (alive.current && !signal.aborted) { setScenesReady(false); } }
  }
  const loadSceneFont = useCallback(async (id: string, signal: AbortSignal) => {
    if (!/^font-[0-9a-f]{32}$/.test(id)) return null;
    try {
      const response = await fetch(`/api/designer/fonts/${id}`, { headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
      if (response.status === 401 && !signal.aborted) onUnauthorized?.();
      return await readFontResponse(response, signal);
    } catch { return null; }
  }, [token, onUnauthorized]);
  async function fetchFonts(signal: AbortSignal) {
    try {
      const response = await fetch('/api/designer/fonts', { headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
      if (response.status === 401 && !signal.aborted) onUnauthorized?.();
      if (!response.ok) throw new Error();
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !Array.isArray((data as { fonts?: unknown }).fonts)) throw new Error();
      const entries = (data as { fonts: unknown[] }).fonts;
      if (entries.length > 3 || entries.some(entry => !entry || typeof entry !== 'object' || !/^font-[0-9a-f]{32}$/.test(String((entry as {id?: unknown}).id)) || ((entry as {name?: unknown}).name !== null && (typeof (entry as {name?: unknown}).name !== 'string' || String((entry as {name: string}).name).length > 80)))) throw new Error();
      const selection = (data as { selection?: { body?: unknown; display?: unknown } }).selection;
      const validId = (id: unknown) => id === null || (typeof id === 'string' && /^font-[0-9a-f]{32}$/.test(id));
      if (!selection || !validId(selection.body) || !validId(selection.display)) throw new Error();
      if (alive.current && !signal.aborted) { setFonts(entries as Array<{id: string; name: string | null}>); setLiveFonts(selection as {body: string | null; display: string | null}); }
    } catch { if (alive.current && !signal.aborted) setNotice('Не удалось загрузить библиотеку шрифтов. Попробуйте обновить список.'); }
  }
  async function fetchImages(signal: AbortSignal) {
    try {
      const purposes = ['logo', 'background', 'ornament'] as const;
      const lists = await Promise.all(purposes.map(async purpose => {
        const response = await fetch(`/api/designer/images/${purpose}`, { headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
        if (response.status === 401 && !signal.aborted) onUnauthorized?.();
        if (!response.ok) throw new Error();
        const data: unknown = await response.json();
        if (!data || typeof data !== 'object' || !Array.isArray((data as {images?: unknown}).images)) throw new Error();
        const entries = (data as {images: unknown[]}).images;
        if (entries.length > 100 || entries.some(item => !item || typeof item !== 'object' || typeof (item as {id?: unknown}).id !== 'string' || !/^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test((item as {id: string}).id))) throw new Error();
        return entries.map(item => (item as {id: string}).id);
      }));
      const selections = await Promise.all((['logo', 'welcome', 'ornament'] as const).map(async target => {
        const response = await fetch(`/api/designer/selection/${target}`, { headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
        if (response.status === 401 && !signal.aborted) onUnauthorized?.();
        if (!response.ok) throw new Error();
        const data: unknown = await response.json();
        const selection = data && typeof data === 'object' ? (data as {selection?: unknown}).selection : null;
        if (!selection || typeof selection !== 'object' || Array.isArray(selection)) throw new Error();
        const value = selection as {kind?: unknown; id?: unknown; style?: unknown};
        return value.kind === 'asset' && typeof value.id === 'string' && /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(value.id) && (target !== 'ornament' || value.style === 'custom') ? value.id : undefined;
      }));
      if (alive.current && !signal.aborted) { setImageLists({ logo: lists[0], background: lists[1], ornament: lists[2] }); setLiveImages({ logo: selections[0], welcome: selections[1], ornament: selections[2] }); }
    } catch { if (alive.current && !signal.aborted) setNotice('Не удалось загрузить библиотеку изображений. Попробуйте обновить список.'); }
  }
  function choose(next: DraftTemplate | null) {
    if (next?.id === current?.id || busy || (changed && !window.confirm('Несохранённые изменения будут потеряны. Продолжить?'))) return;
    setCurrent(next); setAppearanceDirty(false); setGuideDirty(false); setSceneDirty(false); setSection('content'); setFontDraft({ ...(next?.visual.fonts ?? {}) }); setImageDraft({ ...(next?.visual.images ?? {}) }); const value = formFor(view, next ?? undefined); setForm(value); setBaseline(value); setNotice('');
    if (next && controller.current) { void fetchImages(controller.current.signal); void fetchScenes(controller.current.signal); }
  }
  async function perform(action: 'save' | 'fonts' | 'images' | 'submit' | 'remove') {
    if (lock.current || !controller.current || controller.current.signal.aborted || sceneDirty) return;
    if (action === 'save' && (!valid || (current && current.status !== 'draft'))) return;
    if (action === 'fonts' && (!current || current.status !== 'draft' || !fontChanged)) return;
    if (action === 'images' && (!current || current.status !== 'draft' || !imageChanged)) return;
    if ((action === 'submit' || action === 'remove') && (!current || current.status !== 'draft' || changed)) return;
    if (action === 'submit' && !window.confirm('Отправить шаблон на рассмотрение? Изменить его после отправки нельзя.')) return;
    if (action === 'remove' && !window.confirm('Удалить черновик?')) return;
    const c = controller.current; const api = designerDraftApi(token, c.signal, onUnauthorized);
    lock.current = true; setBusy(true); setNotice('');
    try {
      if (action === 'remove' && current) {
        await api.remove(current.id, current.revision);
        if (!alive.current || c.signal.aborted) return;
        setItems(old => old.filter(item => item.id !== current.id)); setCurrent(null); setFontDraft({}); setImageDraft({});
        const value = formFor(view); setForm(value); setBaseline(value); setNotice('Черновик удалён.');
      } else {
        const content = { ...(current?.content ?? {}), name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome };
        const saved = action === 'submit' && current ? await api.submit(current.id, current.revision) : action === 'fonts' && current ? await api.saveVisual(current.id, current.revision, { ...current.visual, fonts: fontDraft }) : action === 'images' && current ? await api.saveVisual(current.id, current.revision, { ...current.visual, images: imageDraft }) : current ? await api.save(current.id, current.revision, form.name, content) : await api.create(form.name, content);
        if (!alive.current || c.signal.aborted) return;
        const expectedStatus = action === 'submit' ? 'submitted' : 'draft';
        if (saved.propertyId !== view.id || saved.status !== expectedStatus || (current && (saved.id !== current.id || saved.revision <= current.revision))) throw new Error('Unexpected response');
        setItems(old => [saved, ...old.filter(item => item.id !== saved.id)]); setCurrent(saved);
        if (action === 'fonts') setFontDraft({ ...saved.visual.fonts });
        else if (action === 'images') setImageDraft({ ...saved.visual.images });
        else { const value = formFor(view, saved); setForm(value); setBaseline(value); if (!current) { setFontDraft({ ...saved.visual.fonts }); setImageDraft({ ...saved.visual.images }); void fetchImages(c.signal); } }
        setNotice(action === 'submit' ? 'Шаблон отправлен на рассмотрение. На телевизорах ничего не изменилось.' : action === 'fonts' ? 'Шрифты сохранены в черновике. На телевизорах ничего не изменилось.' : action === 'images' ? 'Изображения сохранены в черновике. На телевизорах ничего не изменилось.' : 'Черновик сохранён. На телевизорах ничего не изменилось.');
      }
    } catch { if (alive.current && !c.signal.aborted) setNotice('Результат операции не подтверждён. Ваши правки остаются в форме; перед повтором проверьте список шаблонов и возможный конфликт версий.'); }
    finally { lock.current = false; if (alive.current && !c.signal.aborted) setBusy(false); }
  }
  const saveAppearance: DesignerAppearanceSave = async (propertyId, patch, expected) => {
    if (!current || current.status !== 'draft' || propertyId !== view.id || lock.current || !controller.current || controller.current.signal.aborted) throw new Error('Draft unavailable');
    const previous = Object.hasOwn(current.content, 'tvAppearance') ? current.content.tvAppearance ?? null : view.tvAppearance ?? null;
    if (JSON.stringify(previous) !== JSON.stringify(expected.tvAppearance)) throw new Error('Draft changed');
    const c = controller.current; lock.current = true; setBusy(true);
    try {
      const saved = await designerDraftApi(token, c.signal, onUnauthorized).save(current.id, current.revision, current.name, { ...current.content, ...patch });
      if (!alive.current || c.signal.aborted || saved.propertyId !== view.id || saved.id !== current.id || saved.status !== 'draft' || saved.revision <= current.revision) throw new Error('Draft unavailable');
      setItems(old => [saved, ...old.filter(item => item.id !== saved.id)]); setCurrent(saved);
      return { view: { ...view, ...saved.content, name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome, id: view.id }, liveUpdate: 'draft' };
    } finally { lock.current = false; if (alive.current && !c.signal.aborted) setBusy(false); }
  };
  const saveGuide: DesignerGuideSave = async (propertyId, patch, expected) => {
    if (!current || current.status !== 'draft' || propertyId !== view.id || lock.current || !controller.current || controller.current.signal.aborted || view.guideReadOnly) throw new Error('Draft unavailable');
    for (const field of ['guestGuide', 'customGuide'] as const) if (Object.hasOwn(patch, field)) {
      const previous = Object.hasOwn(current.content, field) ? current.content[field] : view[field];
      if (JSON.stringify(previous) !== JSON.stringify(expected[field])) throw new Error('Draft changed');
    }
    const c = controller.current; lock.current = true; setBusy(true);
    try {
      const saved = await designerDraftApi(token, c.signal, onUnauthorized).save(current.id, current.revision, current.name, { ...current.content, ...patch });
      if (!alive.current || c.signal.aborted || saved.propertyId !== view.id || saved.id !== current.id || saved.status !== 'draft' || saved.revision <= current.revision) throw new Error('Draft unavailable');
      setItems(old => [saved, ...old.filter(item => item.id !== saved.id)]); setCurrent(saved);
      return { view: { ...view, ...saved.content, name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome, id: view.id }, liveUpdate: 'draft' };
    } finally { lock.current = false; if (alive.current && !c.signal.aborted) setBusy(false); }
  };
  const saveScenes = async (visual: DraftTemplate['visual'], revision: number) => {
    if (!current || current.status !== 'draft' || !scenesReady || revision !== current.revision || lock.current || !controller.current || controller.current.signal.aborted) throw new Error('Draft unavailable');
    const expected: SceneChanges = {};
    for (const key of Object.keys(visual.scenes) as Array<keyof SceneChanges>) expected[key] = publishedScenes[key] ?? null;
    const c = controller.current; lock.current = true; setBusy(true);
    try {
      const saved = await designerDraftApi(token, c.signal, onUnauthorized).saveVisual(current.id, revision, visual, expected);
      if (!alive.current || c.signal.aborted || saved.propertyId !== view.id || saved.id !== current.id || saved.status !== 'draft' || saved.revision <= revision) throw new Error('Draft unavailable');
      setItems(old => [saved, ...old.filter(item => item.id !== saved.id)]); setCurrent(saved);
      return { visual: saved.visual, revision: saved.revision };
    } finally { lock.current = false; if (alive.current && !c.signal.aborted) setBusy(false); }
  };
  const previewImages: DesignerPreviewImages = { logo: Object.hasOwn(imageDraft, 'logo') ? imageDraft.logo ?? undefined : liveImages.logo, welcome: Object.hasOwn(imageDraft, 'welcome') ? imageDraft.welcome ?? undefined : liveImages.welcome, ornament: Object.hasOwn(imageDraft, 'ornament') ? imageDraft.ornament ?? undefined : liveImages.ornament };
  return <section aria-label="Шаблоны дизайнера" className="designer-workspace">
    <h2>Шаблоны дизайнера</h2><p>Изменения сохраняются в черновик и применяются только после согласования. Сцены добавляют статические слои; редактирование существующих элементов ограничено поддерживаемыми настройками.</p>
    {loading && <p role="status">Загрузка шаблонов…</p>}{notice && <p role="status">{notice}</p>}
    <nav aria-label="Список шаблонов"><button type="button" disabled={loading || busy} aria-pressed={!current} onClick={() => choose(null)}>Новый шаблон</button>{items.map(item => <button type="button" key={item.id} disabled={busy} aria-pressed={current?.id === item.id} onClick={() => choose(item)}>{item.name} · {status[item.status]}</button>)}</nav>
    {current && <nav className="designer-tabs" aria-label="Редактирование шаблона"><button type="button" aria-pressed={section === 'content'} onClick={() => { setSection('content'); window.requestAnimationFrame(() => window.dispatchEvent(new window.Event('resize'))); }}>Тексты и ресурсы</button><button type="button" aria-pressed={section === 'appearance'} onClick={() => { setSection('appearance'); window.requestAnimationFrame(() => window.dispatchEvent(new window.Event('resize'))); }}>Размеры и расположение</button><button type="button" aria-pressed={section === 'guide'} onClick={() => { setSection('guide'); window.requestAnimationFrame(() => window.dispatchEvent(new window.Event('resize'))); }}>Карточки и разделы</button><button type="button" aria-pressed={section === 'scenes'} onClick={() => { setSection('scenes'); window.requestAnimationFrame(() => window.dispatchEvent(new window.Event('resize'))); }}>Сцены экранов</button></nav>}
    <div hidden={section !== 'content'}><fieldset disabled={loading || busy || sceneDirty || (current !== null && current.status !== 'draft')} className="designer-controls">
      <label>Название шаблона<input aria-label="Название шаблона" maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
      <label>Название отеля<input aria-label="Название отеля" maxLength={120} value={form.hotel} onChange={e => setForm({ ...form, hotel: e.target.value })} /></label>
      <label>Подзаголовок<input aria-label="Подзаголовок" maxLength={200} value={form.subtitle} onChange={e => setForm({ ...form, subtitle: e.target.value })} /></label>
      <label>Приветствие<textarea aria-label="Приветствие" maxLength={4000} value={form.welcome} onChange={e => setForm({ ...form, welcome: e.target.value })} /></label>
      <button type="button" disabled={!valid || (!!current && !formChanged)} onClick={() => void perform('save')}>{busy ? 'Сохранение…' : 'Сохранить черновик'}</button>
      {current && <div className="designer-control-group"><h3>Шрифты в этом шаблоне</h3><p>Выберите шрифт или оставьте текущий без изменений. Сохранение здесь не меняет телевизоры.</p>
        {(['body', 'display'] as const).map(slot => <label key={slot}>{slot === 'body' ? 'Основной текст' : 'Заголовки'}
          <select aria-label={slot === 'body' ? 'Основной шрифт шаблона' : 'Шрифт заголовков шаблона'} value={!Object.hasOwn(fontDraft, slot) ? 'unchanged' : fontDraft[slot] ?? 'builtin'} onChange={event => setFontDraft(old => { const next = { ...old }; if (event.target.value === 'unchanged') delete next[slot]; else next[slot] = event.target.value === 'builtin' ? null : event.target.value; return next; })}>
            <option value="unchanged">Не изменять</option><option value="builtin">Встроенный шрифт</option>
            {fontDraft[slot] && !fonts.some(font => font.id === fontDraft[slot]) && <option value={fontDraft[slot]!}>Недоступный шрифт · {fontDraft[slot]}</option>}
            {fonts.map((font, i) => <option key={font.id} value={font.id}>{font.name || `Шрифт ${i + 1}`}</option>)}
          </select></label>)}
        <button type="button" onClick={() => { if (controller.current) void fetchFonts(controller.current.signal); }}>Обновить список шрифтов</button>{' '}
        <button type="button" disabled={!fontChanged} onClick={() => void perform('fonts')}>Сохранить шрифты в черновик</button>
      </div>}
      {current && <div className="designer-control-group"><h3>Изображения в этом шаблоне</h3><p>Фон выезда в образце не показывается. При удалении изображения фона образец может отличаться от ТВ; для узора будет выбран классический стиль.</p>
        {(['logo', 'welcome', 'checkout', 'ornament'] as const).map(target => {
          const label = ({ logo: 'Логотип шаблона', welcome: 'Фон приветствия шаблона', checkout: 'Фон выезда шаблона', ornament: 'Узор шаблона' })[target];
          const list = imageLists[target === 'logo' ? 'logo' : target === 'ornament' ? 'ornament' : 'background'];
          return <label key={target}>{label}<select aria-label={label} value={!Object.hasOwn(imageDraft, target) ? 'unchanged' : imageDraft[target] ?? 'clear'} onChange={event => { const value = event.target.value; setImageDraft(old => { const next = { ...old }; if (value === 'unchanged') delete next[target]; else next[target] = value === 'clear' ? null : value; return next; }); }}>
            <option value="unchanged">Не изменять</option><option value="clear">Удалить изображение</option>
            {imageDraft[target] && !list.includes(imageDraft[target]!) && <option value={imageDraft[target]!}>Недоступно · {imageDraft[target]}</option>}
            {list.map(id => <option key={id} value={id}>{id}</option>)}
          </select></label>;
        })}
        <button type="button" onClick={() => { if (controller.current) void fetchImages(controller.current.signal); }}>Обновить список изображений</button>{' '}
        <button type="button" disabled={!imageChanged} onClick={() => void perform('images')}>Сохранить изображения в черновик</button>
      </div>}
      {current && <>{appearanceDirty && <p role="status">Перед отправкой сохраните изменения в разделе «Размеры и расположение».</p>}{guideDirty && <p role="status">Перед отправкой сохраните изменения карточек и разделов.</p>}<button type="button" disabled={changed} onClick={() => void perform('submit')}>Отправить на рассмотрение</button><button type="button" disabled={changed} onClick={() => void perform('remove')}>Удалить черновик</button></>}
    </fieldset>
    <Preview token={token} selection={{ body: Object.hasOwn(fontDraft, 'body') ? fontDraft.body ?? null : liveFonts.body, display: Object.hasOwn(fontDraft, 'display') ? fontDraft.display ?? null : liveFonts.display }} images={previewImages} view={{ ...view, ...current?.content, name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome, id: view.id }} /></div>
    {current && <div hidden={section !== 'appearance'}><DesignerAppearanceEditor key={current.id} view={{ ...view, ...current.content, name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome, id: view.id }} onSave={saveAppearance} images={previewImages} previewFonts={{ body: Object.hasOwn(fontDraft, 'body') ? fontDraft.body ?? null : liveFonts.body, display: Object.hasOwn(fontDraft, 'display') ? fontDraft.display ?? null : liveFonts.display }} fontToken={token} onUnauthorized={onUnauthorized} onDirtyChange={setAppearanceDirty} disabled={busy || sceneDirty || current.status !== 'draft'} /></div>}
    {current && <div hidden={section !== 'guide'}><DesignerGuideEditor key={current.id} view={{ ...view, ...current.content, name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome, id: view.id }} onSave={saveGuide} images={previewImages} onDirtyChange={setGuideDirty} disabled={busy || sceneDirty || current.status !== 'draft'} /></div>}
    {current && <div hidden={section !== 'scenes'}>
      {!scenesReady ? <p role="status">Редактор сцен пока недоступен. Проверьте включение сцен и соединение.</p> : <DesignerDraftVisualPanel key={current.id} initial={current.visual} revision={current.revision} publishedScenes={publishedScenes} disabled={busy || current.status !== 'draft'} onDirtyChange={setSceneDirty} images={[...new Set([...imageLists.logo, ...imageLists.background, ...imageLists.ornament])].map(id => ({ id, label: id }))} fonts={fonts.map((font, i) => ({ id: font.id, label: font.name || `Шрифт ${i + 1}` }))} loadFont={loadSceneFont} onSave={saveScenes} />}
    </div>}
  </section>;
}
