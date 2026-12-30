import { useEffect, useRef, useState } from 'react';
import type { GuestGuideItem } from '../../../server/types';
import { parseDesignerPatch } from '../../../server/designerPatch';
import { designerSampleMessage, type DesignerPreviewImages, type DesignerPreviewView } from '../../lib/designerSamplePreview';
import { validateGuidePreviewDraft, type GuidePreviewDraft } from '../../lib/designPreview';
import { CustomGuideEditor } from './CustomGuideEditor';

type GuidePatch = Partial<GuidePreviewDraft>;
export type DesignerGuideSave = (propertyId: string, patch: GuidePatch, expected: GuidePatch) => Promise<{ view: DesignerPreviewView; liveUpdate: 'requested' | 'failed' | 'draft' }>;
type DesignerGuideRead = (signal: AbortSignal) => Promise<DesignerPreviewView>;
const snapshot = (view: DesignerPreviewView): GuidePreviewDraft => JSON.parse(JSON.stringify({ guestGuide: view.guestGuide, customGuide: view.customGuide }));
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Unconnected designer UI candidate; scope and identity remain server responsibilities. */
type GuideEditorProps = { view: DesignerPreviewView; onSave: DesignerGuideSave; onRead?: DesignerGuideRead; images?: DesignerPreviewImages; onDirtyChange?: (changed: boolean) => void; disabled?: boolean };
export function DesignerGuideEditor(props: GuideEditorProps) {
  if (props.view.guideReadOnly) return <section className="designer-card" aria-label="Редактор гида отеля"><h2>Карточки и разделы гида</h2><p role="alert">Гид содержит старые или неподдерживаемые данные. Редактирование заблокировано, чтобы не потерять их. Требуется проверка администратором.</p></section>;
  return <Editor key={props.view.id} {...props} />;
}
function Editor({ view, onSave, onRead, images, onDirtyChange, disabled = false }: GuideEditorProps) {
  const [baseline, setBaseline] = useState(() => snapshot(view));
  const [draft, setDraft] = useState(() => snapshot(view));
  const [expandedCard, setExpandedCard] = useState<string | null>(() => view.guestGuide[0]?.id ?? null);
  const [notice, setNotice] = useState(''); const [pending, setPending] = useState(false);
  const [currentGuide, setCurrentGuide] = useState<GuidePreviewDraft | null>(null);
  const readController = useRef<AbortController | null>(null);
  const [scale, setScale] = useState(0);
  const container = useRef<HTMLDivElement>(null); const frame = useRef<HTMLIFrameElement>(null);
  const alive = useRef(false); const busy = useRef(false); const nextId = useRef(0);
  const latest = useRef({ view, draft, images }); latest.current = { view, draft, images };
  useEffect(() => { alive.current = true; return () => { alive.current = false; readController.current?.abort(); }; }, []);
  useEffect(() => {
    const element = container.current; if (!element) return;
    const resize = () => setScale(element.clientWidth / 1280); resize();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }
    const observer = new ResizeObserver(resize); observer.observe(element); return () => observer.disconnect();
  }, []);
  function sendPreview() {
    const { view: current, draft: guide, images: chosen } = latest.current;
    const message = designerSampleMessage(current, current.tvAppearance ?? null, 'guide', chosen, guide);
    if (message) frame.current?.contentWindow?.postMessage(message, window.location.origin);
  }
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.source === frame.current?.contentWindow && event.data?.type === 'hotel-tv-design-preview-ready') sendPreview();
    };
    window.addEventListener('message', receive); return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => { sendPreview(); }, [view, draft, images]);
  const previewValid = Boolean(validateGuidePreviewDraft(draft));
  const changedGuide = !equal(baseline.guestGuide, draft.guestGuide);
  const changedCustom = !equal(baseline.customGuide, draft.customGuide);
  useEffect(() => { onDirtyChange?.(changedGuide || changedCustom); }, [changedGuide, changedCustom, onDirtyChange]);
  const patch: GuidePatch = {}; const expected: GuidePatch = {};
  if (changedGuide) { patch.guestGuide = draft.guestGuide; expected.guestGuide = baseline.guestGuide; }
  if (changedCustom) { patch.customGuide = draft.customGuide; expected.customGuide = baseline.customGuide; }
  let valid = changedGuide || changedCustom;
  if (valid) { try { parseDesignerPatch(patch); parseDesignerPatch(expected); } catch { valid = false; } }
  function updateGuide(index: number, item: GuestGuideItem) {
    setDraft(current => ({ ...current, guestGuide: current.guestGuide.map((entry, i) => i === index ? item : entry) }));
  }
  function addCard() {
    if (draft.guestGuide.length >= 200) return;
    const ids = new Set(draft.guestGuide.map(item => item.id));
    let id: string;
    do { id = `guide-${Date.now().toString(36)}-${(nextId.current++).toString(36)}`; } while (ids.has(id));
    setDraft(current => ({ ...current, guestGuide: [...current.guestGuide, { id, category: 'room', title: 'Новая карточка', description: '' }] }));
    setExpandedCard(id);
  }
  async function readCurrent() {
    if (!onRead || busy.current) return;
    const controller = new AbortController(); readController.current = controller;
    busy.current = true; setPending(true); setNotice(''); setCurrentGuide(null);
    try {
      const current = await onRead(controller.signal);
      if (!alive.current || controller.signal.aborted) return;
      if (current.id !== view.id || current.guideReadOnly) throw new Error('Unexpected or incompatible guide');
      const parsed = validateGuidePreviewDraft({ guestGuide: current.guestGuide, customGuide: current.customGuide });
      if (!parsed) throw new Error('Invalid guide');
      setCurrentGuide(JSON.parse(JSON.stringify(parsed)));
      setNotice('Текущий гид загружен для сравнения. Ваши правки не изменены.');
    } catch {
      if (alive.current && !controller.signal.aborted) setNotice('Не удалось загрузить текущий гид. Ваши правки не изменены.');
    } finally {
      if (readController.current === controller) readController.current = null;
      busy.current = false; if (alive.current && !controller.signal.aborted) setPending(false);
    }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!valid || busy.current || disabled) return;
    busy.current = true; setPending(true); setNotice(''); setCurrentGuide(null);
    try {
      const result = await onSave(view.id, patch, expected);
      if (!alive.current) return;
      if (result.view.id !== view.id) throw new Error('Unexpected property');
      const saved = snapshot(result.view); setBaseline(saved); setDraft(saved);
      setNotice(result.liveUpdate === 'draft' ? 'Гид сохранён в черновике. На телевизорах ничего не изменилось.' : result.liveUpdate === 'failed' ? 'Гид сохранён, но отправка обновления ТВ не удалась.' : 'Гид сохранён; обновление запрошено. Получение на ТВ не подтверждено.');
    } catch { if (alive.current) setNotice('Не удалось подтвердить сохранение. Правки остаются в форме; проверьте текущие данные перед повтором.'); }
    finally { busy.current = false; if (alive.current) setPending(false); }
  }
  return <section aria-label="Редактор гида отеля" className="designer-guide-layout"><div className="designer-card designer-guide">
    <span className="designer-eyebrow">ГОСТЕВОЙ ГИД</span><h2>Карточки и разделы гида</h2>
    <p>Редактируйте карточки и разделы. {onDirtyChange ? 'Изменения попадут на ТВ только после рассмотрения администратором.' : 'Изменения попадут на ТВ только после сохранения.'}</p>
    <form className="designer-controls" onSubmit={save}>
      <fieldset disabled={pending || disabled}>
        <h3>Карточки гида</h3>
        {draft.guestGuide.map((item, index) => <details className="designer-guide-card" key={item.id} open={expandedCard === item.id} onToggle={event => {
          const open = event.currentTarget.open;
          setExpandedCard(current => open ? item.id : current === item.id ? null : current);
        }}>
          <summary><span>{item.title || `Карточка ${index + 1}`}</span><span>{expandedCard === item.id ? 'Свернуть' : 'Изменить'}</span></summary>
          <div className="designer-guide-fields"><label>Раздел <select aria-label={`Раздел карточки ${index + 1}`} value={item.category} onChange={e => {
            const category = e.target.value;
            if (category === 'room' || category === 'dining' || category === 'local' || category === 'services') updateGuide(index, { ...item, category });
          }}><option value="room">Номер</option><option value="dining">Ресторан</option><option value="local">Рядом</option><option value="services">Услуги</option></select></label>
          <label>Название <input aria-label={`Название карточки ${index + 1}`} value={item.title} maxLength={120} required onChange={e => updateGuide(index, { ...item, title: e.target.value })} /></label>
          <label>Описание <textarea aria-label={`Описание карточки ${index + 1}`} value={item.description} maxLength={4000} onChange={e => updateGuide(index, { ...item, description: e.target.value })} /></label>
          <label>Подпись <input aria-label={`Подпись карточки ${index + 1}`} value={item.highlight ?? ''} maxLength={300} onChange={e => {
            const next = { ...item }; if (e.target.value) next.highlight = e.target.value; else delete next.highlight; updateGuide(index, next);
          }} /></label>
          <div className="designer-guide-actions"><button type="button" disabled={index === 0} onClick={() => setDraft(current => {
            const list = [...current.guestGuide]; [list[index - 1], list[index]] = [list[index], list[index - 1]]; return { ...current, guestGuide: list };
          })}>Выше</button>
          <button type="button" disabled={index === draft.guestGuide.length - 1} onClick={() => setDraft(current => {
            const list = [...current.guestGuide]; [list[index], list[index + 1]] = [list[index + 1], list[index]]; return { ...current, guestGuide: list };
          })}>Ниже</button>
          <button type="button" onClick={() => { if (window.confirm(`Удалить «${item.title}»? ${onDirtyChange ? 'На ТВ изменение попадёт после согласования.' : 'Изменения вступят в силу после сохранения.'}`)) setDraft(current => ({ ...current, guestGuide: current.guestGuide.filter((_, i) => i !== index) })); }}>Удалить карточку</button></div>
          </div>
        </details>)}
        <button type="button" onClick={addCard} disabled={draft.guestGuide.length >= 200}>Добавить карточку</button>
        <CustomGuideEditor nodes={draft.customGuide} onChange={nodes => setDraft(current => ({ ...current, customGuide: nodes }))} />
        <button className="designer-primary" type="submit" disabled={!valid}>{pending ? 'Сохранение…' : 'Сохранить гид'}</button>
      </fieldset>
    </form>
    {notice && <p className="designer-notice" role="status">{notice}</p>}
    {onRead && <div aria-label="Сравнение с текущим гидом">
      <button type="button" disabled={pending} onClick={() => void readCurrent()}>Загрузить текущий гид для сравнения</button>
      {currentGuide && <>
        <p>Снимок на момент загрузки; позже гид мог снова измениться. Ваши правки остаются в форме. Автоматического объединения нет.</p>
        <pre aria-label="Текущий гид на момент загрузки" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '24rem', overflow: 'auto' }}>{JSON.stringify(currentGuide, null, 2)}</pre>
        <button type="button" disabled={pending} onClick={() => {
          if (!window.confirm('Отбросить все несохранённые правки гида и заменить форму загруженным снимком?')) return;
          setBaseline(currentGuide); setDraft(currentGuide); setCurrentGuide(null);
          setNotice('Форма заменена загруженным снимком. Если гид снова изменился, сохранение будет отклонено.');
        }}>Отбросить правки и открыть снимок</button>
      </>}
    </div>}
    </div>
    <div className="designer-card designer-preview-card designer-guide-preview-card">
      <div className="designer-card-heading"><span className="designer-eyebrow">ПРЕДПРОСМОТР</span><h2>Гостевой гид</h2><p>Нажимайте разделы и карточки, чтобы проверить их вид на экране.</p></div>
      {!previewValid && <p className="designer-notice" role="status">Образец не обновляется, пока поля гида заполнены некорректно.</p>}
      <div ref={container} className="designer-guide-preview" style={{ width: '100%', height: `${scale * 720}px`, overflow: 'hidden', position: 'relative' }}>
        <iframe ref={frame} title="Образец гида ТВ" src="/admin/design-preview" onLoad={sendPreview} style={{ position: 'absolute', top: 0, left: 0, width: '1280px', height: '720px', border: 0, transform: `scale(${scale})`, transformOrigin: 'top left' }} />
      </div>
      <p className="designer-preview-caption"><span /> Образец не содержит данных гостей</p>
    </div>
  </section>;
}
