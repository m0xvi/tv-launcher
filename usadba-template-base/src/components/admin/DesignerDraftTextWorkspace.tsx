import { useEffect, useRef, useState } from 'react';
import type { DraftTemplate } from '../../../server/designerDraftTemplates';
import type { DesignerPreviewView } from '../../lib/designerSamplePreview';
import { designerDraftApi } from '../../lib/designerDraftApi';
import { DesignerSamplePreview } from './DesignerSamplePreview';

type Form = { name: string; hotel: string; subtitle: string; welcome: string };
const formFor = (view: DesignerPreviewView, draft?: DraftTemplate): Form => ({
  name: draft?.name ?? '', hotel: draft?.content.name ?? view.name,
  subtitle: draft?.content.subtitle ?? view.subtitle, welcome: draft?.content.defaultWelcomeNote ?? view.defaultWelcomeNote,
});
const status: Record<DraftTemplate['status'], string> = { draft: 'Черновик', submitted: 'На рассмотрении', approved: 'Одобрен', rejected: 'Отклонён' };
function Preview({ view }: { view: DesignerPreviewView }) {
  const container = useRef<HTMLDivElement>(null); const [scale, setScale] = useState(0);
  useEffect(() => {
    const element = container.current; if (!element) return;
    const resize = () => setScale(element.clientWidth / 1280); resize();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }
    const observer = new ResizeObserver(resize); observer.observe(element); return () => observer.disconnect();
  }, []);
  return <div ref={container} className="designer-preview-frame" aria-label="Образец главного экрана" style={{ height: `${scale * 720}px` }}><div className="designer-preview-canvas" style={{ transform: `scale(${scale})` }}><DesignerSamplePreview view={view} draft={view.tvAppearance ?? null} screen="home" /></div></div>;
}

/** Candidate draft-only text workflow. Does not mount or call any live-writing endpoint. */
export function DesignerDraftTextWorkspace({ token, view, onUnauthorized }: { token: string; view: DesignerPreviewView; onUnauthorized?: () => void }) {
  return <Workspace key={`${view.id}:${token}`} token={token} view={view} onUnauthorized={onUnauthorized} />;
}
function Workspace({ token, view, onUnauthorized }: { token: string; view: DesignerPreviewView; onUnauthorized?: () => void }) {
  const [items, setItems] = useState<DraftTemplate[]>([]); const [current, setCurrent] = useState<DraftTemplate | null>(null);
  const [form, setForm] = useState<Form>(() => formFor(view)); const [baseline, setBaseline] = useState<Form>(() => formFor(view));
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');
  const alive = useRef(true); const lock = useRef(false); const controller = useRef<AbortController | null>(null);
  const changed = JSON.stringify(form) !== JSON.stringify(baseline);
  const valid = Boolean(form.name.trim() && form.hotel.trim()) && form.name.length <= 120 && form.hotel.length <= 120 && form.subtitle.length <= 200 && form.welcome.length <= 4000;
  useEffect(() => {
    alive.current = true; const c = new AbortController(); controller.current = c;
    const api = designerDraftApi(token, c.signal, onUnauthorized);
    void api.list().then(drafts => {
      if (!alive.current || c.signal.aborted) return;
      if (drafts.some(d => d.propertyId !== view.id)) throw new Error('Unexpected scope');
      setItems(drafts); setLoading(false);
    }).catch(() => { if (alive.current && !c.signal.aborted) { setNotice('Не удалось загрузить шаблоны. Перезагрузите кабинет и проверьте соединение.'); setLoading(false); } });
    return () => { alive.current = false; c.abort(); controller.current = null; };
  }, [token, view.id]);
  function choose(next: DraftTemplate | null) {
    if (busy || (changed && !window.confirm('Несохранённые изменения будут потеряны. Продолжить?'))) return;
    setCurrent(next); const value = formFor(view, next ?? undefined); setForm(value); setBaseline(value); setNotice('');
  }
  async function perform(action: 'save' | 'submit' | 'remove') {
    if (lock.current || !controller.current || controller.current.signal.aborted) return;
    if (action === 'save' && (!valid || (current && current.status !== 'draft'))) return;
    if (action !== 'save' && (!current || current.status !== 'draft' || changed)) return;
    if (action === 'submit' && !window.confirm('Отправить шаблон на рассмотрение? Изменить его после отправки нельзя.')) return;
    if (action === 'remove' && !window.confirm('Удалить черновик?')) return;
    const c = controller.current; const api = designerDraftApi(token, c.signal, onUnauthorized);
    lock.current = true; setBusy(true); setNotice('');
    try {
      if (action === 'remove' && current) {
        await api.remove(current.id, current.revision);
        if (!alive.current || c.signal.aborted) return;
        setItems(old => old.filter(item => item.id !== current.id)); setCurrent(null);
        const value = formFor(view); setForm(value); setBaseline(value); setNotice('Черновик удалён.');
      } else {
        const content = { ...(current?.content ?? {}), name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome };
        const saved = action === 'submit' && current ? await api.submit(current.id, current.revision) : current ? await api.save(current.id, current.revision, form.name, content) : await api.create(form.name, content);
        if (!alive.current || c.signal.aborted) return;
        const expectedStatus = action === 'submit' ? 'submitted' : 'draft';
        if (saved.propertyId !== view.id || saved.status !== expectedStatus || (current && (saved.id !== current.id || saved.revision <= current.revision))) throw new Error('Unexpected response');
        setItems(old => [saved, ...old.filter(item => item.id !== saved.id)]); setCurrent(saved);
        const value = formFor(view, saved); setForm(value); setBaseline(value);
        setNotice(action === 'submit' ? 'Шаблон отправлен на рассмотрение. На телевизорах ничего не изменилось.' : 'Черновик сохранён. На телевизорах ничего не изменилось.');
      }
    } catch { if (alive.current && !c.signal.aborted) setNotice('Результат операции не подтверждён. Ваши правки остаются в форме; перед повтором проверьте список шаблонов и возможный конфликт версий.'); }
    finally { lock.current = false; if (alive.current && !c.signal.aborted) setBusy(false); }
  }
  return <section aria-label="Шаблоны дизайнера" className="designer-workspace">
    <h2>Шаблоны дизайнера</h2><p>Тексты сохраняются в черновик и применяются только после рассмотрения администратором. В этом разделе пока доступны только тексты.</p>
    {loading && <p role="status">Загрузка шаблонов…</p>}{notice && <p role="status">{notice}</p>}
    <nav aria-label="Список шаблонов"><button type="button" disabled={loading || busy} aria-pressed={!current} onClick={() => choose(null)}>Новый шаблон</button>{items.map(item => <button type="button" key={item.id} disabled={busy} aria-pressed={current?.id === item.id} onClick={() => choose(item)}>{item.name} · {status[item.status]}</button>)}</nav>
    <fieldset disabled={loading || busy || (current !== null && current.status !== 'draft')} className="designer-controls">
      <label>Название шаблона<input aria-label="Название шаблона" maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
      <label>Название отеля<input aria-label="Название отеля" maxLength={120} value={form.hotel} onChange={e => setForm({ ...form, hotel: e.target.value })} /></label>
      <label>Подзаголовок<input aria-label="Подзаголовок" maxLength={200} value={form.subtitle} onChange={e => setForm({ ...form, subtitle: e.target.value })} /></label>
      <label>Приветствие<textarea aria-label="Приветствие" maxLength={4000} value={form.welcome} onChange={e => setForm({ ...form, welcome: e.target.value })} /></label>
      <button type="button" disabled={!valid || (!!current && !changed)} onClick={() => void perform('save')}>{busy ? 'Сохранение…' : 'Сохранить черновик'}</button>
      {current && <><button type="button" disabled={changed} onClick={() => void perform('submit')}>Отправить на рассмотрение</button><button type="button" disabled={changed} onClick={() => void perform('remove')}>Удалить черновик</button></>}
    </fieldset>
    <Preview view={{ ...view, name: form.hotel, subtitle: form.subtitle, defaultWelcomeNote: form.welcome }} />
  </section>;
}
