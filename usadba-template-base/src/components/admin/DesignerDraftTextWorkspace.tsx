import { useEffect, useRef, useState } from 'react';
import type { DraftTemplate } from '../../../server/designerDraftTemplates';
import type { DesignerPreviewView } from '../../lib/designerSamplePreview';
import { designerDraftApi } from '../../lib/designerDraftApi';
import { DesignerSamplePreview } from './DesignerSamplePreview';
import { readFontResponse } from '../../lib/fontBytes';
import { tvBodyFont, tvDisplayFontFallback } from '../../lib/tvAppearanceControls';

type Form = { name: string; hotel: string; subtitle: string; welcome: string };
const formFor = (view: DesignerPreviewView, draft?: DraftTemplate): Form => ({
  name: draft?.name ?? '', hotel: draft?.content.name ?? view.name,
  subtitle: draft?.content.subtitle ?? view.subtitle, welcome: draft?.content.defaultWelcomeNote ?? view.defaultWelcomeNote,
});
const status: Record<DraftTemplate['status'], string> = { draft: 'Черновик', submitted: 'На рассмотрении', approved: 'Одобрен', rejected: 'Отклонён' };
function Preview({ view, token, selection }: { view: DesignerPreviewView; token: string; selection: { body: string | null; display: string | null } }) {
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
  return <>{fontError && <p role="status">Шрифт не удалось показать в образце; используется запасной.</p>}<div ref={container} className="designer-preview-frame" aria-label="Образец главного экрана" style={{ height: `${scale * 720}px` }}><div className="designer-preview-canvas" style={{ transform: `scale(${scale})` }}><DesignerSamplePreview view={view} draft={view.tvAppearance ?? null} screen="home" /></div></div></>;
}

/** Candidate draft-only text workflow. Does not mount or call any live-writing endpoint. */
export function DesignerDraftTextWorkspace({ token, view, onUnauthorized }: { token: string; view: DesignerPreviewView; onUnauthorized?: () => void }) {
  return <Workspace key={`${view.id}:${token}`} token={token} view={view} onUnauthorized={onUnauthorized} />;
}
function Workspace({ token, view, onUnauthorized }: { token: string; view: DesignerPreviewView; onUnauthorized?: () => void }) {
  const [items, setItems] = useState<DraftTemplate[]>([]); const [current, setCurrent] = useState<DraftTemplate | null>(null);
  const [form, setForm] = useState<Form>(() => formFor(view)); const [baseline, setBaseline] = useState<Form>(() => formFor(view));
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');
  const [fonts, setFonts] = useState<Array<{ id: string; name: string | null }>>([]);
  const [liveFonts, setLiveFonts] = useState<{ body: string | null; display: string | null }>({ body: null, display: null });
  const [fontDraft, setFontDraft] = useState<DraftTemplate['visual']['fonts']>({});
  const alive = useRef(true); const lock = useRef(false); const controller = useRef<AbortController | null>(null);
  const formChanged = JSON.stringify(form) !== JSON.stringify(baseline);
  const fontChanged = JSON.stringify(fontDraft) !== JSON.stringify(current?.visual.fonts ?? {});
  const changed = formChanged || fontChanged;
  const valid = Boolean(form.name.trim() && form.hotel.trim()) && form.name.length <= 120 && form.hotel.length <= 120 && form.subtitle.length <= 200 && form.welcome.length <= 4000;
  useEffect(() => {
    alive.current = true; const c = new AbortController(); controller.current = c;
    const api = designerDraftApi(token, c.signal, onUnauthorized);
    void fetchFonts(c.signal);
    void api.list().then(drafts => {
      if (!alive.current || c.signal.aborted) return;
      if (drafts.some(d => d.propertyId !== view.id)) throw new Error('Unexpected scope');
      setItems(drafts); setLoading(false);
    }).catch(() => { if (alive.current && !c.signal.aborted) { setNotice('Не удалось загрузить шаблоны. Перезагрузите кабинет и проверьте соединение.'); setLoading(false); } });
    return () => { alive.current = false; c.abort(); controller.current = null; };
  }, [token, view.id]);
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
  function choose(next: DraftTemplate | null) {
    if (busy || (changed && !window.confirm('Несохранённые изменения будут потеряны. Продолжить?'))) return;
    setCurrent(next); setFontDraft({ ...(next?.visual.fonts ?? {}) }); const value = formFor(view, next ?? undefined); setForm(value); setBaseline(value); setNotice('');
  }
  async function perform(action: 'save' | 'fonts' | 'submit' | 'remove') {
    if (lock.current || !controller.current || controller.current.signal.aborted) return;
    if (action === 'save' && (!valid || (current && current.status !== 'draft'))) return;
    if (action === 'fonts' && (!current || current.status !== 'draft' || !fontChanged)) return;
    if ((action === 'submit' || action === 'remove') && (!current || current.status !== 'draft' || changed)) return;
    if (action === 'submit' && !window.confirm('Отправить шаблон на рассмотрение? Изменить его после отправки нельзя.')) return;
    if (action === 'remove' && !window.confirm('Удалить черновик?')) return;
    const c = controller.current; const api = designerDraftApi(token, c.signal, onUnauthorized);
    lock.current = true; setBusy(true); setNotice('');
    try {
      if (action === 'remove' && current) {
        await api.remove(current.id, current.revision);
        if (!alive.current || c.signal.aborted) return;
        setItems(old => old.filter(item => item.id !== current.id)); setCurrent(null); setFontDraft({});
        const value = formFor(view); setForm(value); setBaseline(value); setNotice('Черновик удалён.');
      } else {
        const content = { ...(current?.content ?? {}), name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome };
        const saved = action === 'submit' && current ? await api.submit(current.id, current.revision) : action === 'fonts' && current ? await api.saveVisual(current.id, current.revision, { ...current.visual, fonts: fontDraft }) : current ? await api.save(current.id, current.revision, form.name, content) : await api.create(form.name, content);
        if (!alive.current || c.signal.aborted) return;
        const expectedStatus = action === 'submit' ? 'submitted' : 'draft';
        if (saved.propertyId !== view.id || saved.status !== expectedStatus || (current && (saved.id !== current.id || saved.revision <= current.revision))) throw new Error('Unexpected response');
        setItems(old => [saved, ...old.filter(item => item.id !== saved.id)]); setCurrent(saved);
        if (action === 'fonts') setFontDraft({ ...saved.visual.fonts });
        else { const value = formFor(view, saved); setForm(value); setBaseline(value); if (!current) setFontDraft({ ...saved.visual.fonts }); }
        setNotice(action === 'submit' ? 'Шаблон отправлен на рассмотрение. На телевизорах ничего не изменилось.' : action === 'fonts' ? 'Шрифты сохранены в черновике. На телевизорах ничего не изменилось.' : 'Черновик сохранён. На телевизорах ничего не изменилось.');
      }
    } catch { if (alive.current && !c.signal.aborted) setNotice('Результат операции не подтверждён. Ваши правки остаются в форме; перед повтором проверьте список шаблонов и возможный конфликт версий.'); }
    finally { lock.current = false; if (alive.current && !c.signal.aborted) setBusy(false); }
  }
  return <section aria-label="Шаблоны дизайнера" className="designer-workspace">
    <h2>Шаблоны дизайнера</h2><p>Тексты и выбранные шрифты сохраняются в черновик и применяются только после рассмотрения администратором. Остальные элементы пока недоступны.</p>
    {loading && <p role="status">Загрузка шаблонов…</p>}{notice && <p role="status">{notice}</p>}
    <nav aria-label="Список шаблонов"><button type="button" disabled={loading || busy} aria-pressed={!current} onClick={() => choose(null)}>Новый шаблон</button>{items.map(item => <button type="button" key={item.id} disabled={busy} aria-pressed={current?.id === item.id} onClick={() => choose(item)}>{item.name} · {status[item.status]}</button>)}</nav>
    <fieldset disabled={loading || busy || (current !== null && current.status !== 'draft')} className="designer-controls">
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
      {current && <><button type="button" disabled={changed} onClick={() => void perform('submit')}>Отправить на рассмотрение</button><button type="button" disabled={changed} onClick={() => void perform('remove')}>Удалить черновик</button></>}
    </fieldset>
    <Preview token={token} selection={{ body: Object.hasOwn(fontDraft, 'body') ? fontDraft.body ?? null : liveFonts.body, display: Object.hasOwn(fontDraft, 'display') ? fontDraft.display ?? null : liveFonts.display }} view={{ ...view, name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome }} />
  </section>;
}
