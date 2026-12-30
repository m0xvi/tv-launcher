import { useCallback, useEffect, useRef, useState } from 'react';
import { readFontResponse } from '../../lib/fontBytes';
import type { TvAppearance } from '../../../server/tvAppearance';
import { designerSampleMessage, type DesignerPreviewImages, type DesignerPreviewView } from '../../lib/designerSamplePreview';
import { designPreviewScreen, type DesignPreviewScreen } from '../../lib/designPreview';
import { HOME_SIZE_CONTROLS, ORNAMENT_CONTROLS, homeSize, setHomeSize, tvBodyFont, tvDisplayFontFallback, type HomeSizeControl } from '../../lib/tvAppearanceControls';
import { dragHomeOffset, getHomeOffset, MOVABLE_ELEMENTS, OFFSET_LIMIT, setHomeOffset, type MovableHomeElement } from '../../lib/tvAppearancePosition';

export type DesignerAppearanceSave = (propertyId: string, patch: { tvAppearance: TvAppearance | null }, expected: { tvAppearance: TvAppearance | null }) => Promise<{ view: DesignerPreviewView; liveUpdate: 'requested' | 'failed' | 'draft' }>;
const MOVABLE = MOVABLE_ELEMENTS.filter(item => item.id !== 'guideCard' && item.id !== 'guideAppTile' && item.id !== 'guidePanel');

function SizeControl({ control, value, change }: { control: HomeSizeControl; value: TvAppearance | null; change: (next: TvAppearance | null) => void }) {
  const chosen = homeSize(value, control.id); const number = chosen ?? control.fallback;
  const [text, setText] = useState(String(number));
  useEffect(() => setText(String(number)), [number]);
  return <div className="designer-size-control">
    <label>{control.label} <span className="designer-value">{number} {control.unit}</span>
      <input aria-label={`${control.label}, ползунок`} type="range" min={control.min} max={control.max} step={control.step} value={number} onChange={e => change(setHomeSize(value, control, e.target.valueAsNumber))} />
      <input aria-label={`${control.label}, число`} type="number" min={control.min} max={control.max} step={control.step} value={text} required onChange={e => {
        setText(e.target.value);
        if (e.target.validity.valid && Number.isFinite(e.target.valueAsNumber)) change(setHomeSize(value, control, e.target.valueAsNumber));
      }} onBlur={() => setText(String(number))} />
    </label>
    <button type="button" disabled={chosen === undefined} onClick={() => change(setHomeSize(value, control, null))}>Исходный размер</button>
  </div>;
}

function PositionControl({ axis, selected, value, change }: { axis: 'x' | 'y'; selected: MovableHomeElement; value: TvAppearance | null; change: (next: TvAppearance | null) => void }) {
  const offset = getHomeOffset(value, selected); const number = offset[axis];
  const [text, setText] = useState(String(number));
  useEffect(() => setText(String(number)), [number, selected]);
  return <label className="designer-position-control">{axis === 'x' ? 'Горизонтальный сдвиг' : 'Вертикальный сдвиг'}
    <input aria-label={axis === 'x' ? 'Горизонтальный сдвиг' : 'Вертикальный сдвиг'} type="number" min={-OFFSET_LIMIT} max={OFFSET_LIMIT} step="0.1" value={text} required onChange={e => {
      setText(e.target.value);
      if (e.target.validity.valid && Number.isFinite(e.target.valueAsNumber)) change(setHomeOffset(value, selected, { ...offset, [axis]: e.target.valueAsNumber }));
    }} onBlur={() => setText(String(number))} /> % экрана
  </label>;
}

/** Isolated UI candidate: not mounted in the production app or an account route. */
type AppearanceEditorProps = { view: DesignerPreviewView; onSave: DesignerAppearanceSave; images?: DesignerPreviewImages; onDirtyChange?: (changed: boolean) => void; disabled?: boolean; previewFonts?: { body: string | null; display: string | null }; fontToken?: string; onUnauthorized?: () => void };
export function DesignerAppearanceEditor(props: AppearanceEditorProps) {
  return <Editor key={props.view.id} {...props} />;
}
function Editor({ view, onSave, images, onDirtyChange, disabled = false, previewFonts, fontToken, onUnauthorized }: AppearanceEditorProps) {
  const [baseline, setBaseline] = useState<TvAppearance | null>(() => view.tvAppearance ?? null);
  const [draft, setDraft] = useState<TvAppearance | null>(() => view.tvAppearance ?? null);
  const [screen, setScreen] = useState<DesignPreviewScreen>('home');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({ 'Главный экран': true });
  const [selected, setSelected] = useState<MovableHomeElement>('heading');
  const [notice, setNotice] = useState(''); const [pending, setPending] = useState(false); const [fontError, setFontError] = useState(false);
  const [scale, setScale] = useState(0); const [zoom, setZoom] = useState(100); const [frameVersion, setFrameVersion] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null); const alive = useRef(false); const busy = useRef(false);
  const latest = useRef({ view, draft, screen, images, disabled, previewFonts }); latest.current = { view, draft, screen, images, disabled, previewFonts };
  const faces = useRef(new Map<string, FontFace>()); const unauthorized = useRef(onUnauthorized); unauthorized.current = onUnauthorized;
  const applyFonts = useCallback(() => {
    const node = frame.current?.contentDocument?.querySelector<HTMLElement>('.usadba-tv'); if (!node) return;
    const next = latest.current; const bodyId = next.previewFonts?.body; const displayId = next.previewFonts?.display;
    const body = bodyId && faces.current.has(bodyId) ? `"DraftAppearanceFont-${bodyId}", ` : '';
    const display = displayId && faces.current.has(displayId) ? `"DraftAppearanceFont-${displayId}", ` : '';
    node.style.fontFamily = body + tvBodyFont(next.draft);
    if (display) { node.dataset.customDisplay = 'true'; node.style.setProperty('--tv-custom-display-font', display + tvDisplayFontFallback(next.draft, next.view.fontTheme)); }
    else { delete node.dataset.customDisplay; node.style.removeProperty('--tv-custom-display-font'); }
  }, []);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const element = container.current; if (!element) return;
    const resize = () => setScale(element.clientWidth / 1280);
    resize();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }
    const observer = new ResizeObserver(resize); observer.observe(element); return () => observer.disconnect();
  }, []);
  function sendPreview() {
    const next = latest.current;
    const message = designerSampleMessage(next.view, next.draft, next.screen, next.images);
    if (message) frame.current?.contentWindow?.postMessage(message, window.location.origin);
  }
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'hotel-tv-design-preview-ready') sendPreview();
      if (event.data?.type === 'hotel-tv-design-preview-updated') window.requestAnimationFrame(applyFonts);
    };
    window.addEventListener('message', receive); return () => window.removeEventListener('message', receive);
  }, [applyFonts]);
  useEffect(() => { sendPreview(); }, [view, draft, screen, images]);
  useEffect(() => { applyFonts(); }, [previewFonts?.body, previewFonts?.display, view, draft, applyFonts]);
  const fontIds = [...new Set([previewFonts?.body, previewFonts?.display].filter((id): id is string => typeof id === 'string' && /^font-[0-9a-f]{32}$/.test(id)))].sort().join(',');
  useEffect(() => {
    const doc = frame.current?.contentDocument; const win = frame.current?.contentWindow as (Window & typeof globalThis) | null;
    if (!doc || !win) return;
    const controller = new AbortController(); let active = true; const installed: FontFace[] = [];
    faces.current.clear(); setFontError(false); applyFonts();
    if (fontIds && (!fontToken || typeof win.FontFace !== 'function' || !doc.fonts?.add)) setFontError(true);
    else if (fontIds && fontToken) void Promise.all(fontIds.split(',').map(async id => {
      try {
        const response = await fetch(`/api/designer/fonts/${id}`, { headers: { Authorization: `Bearer ${fontToken}` }, signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
        if (response.status === 401 && !controller.signal.aborted) unauthorized.current?.();
        const bytes = await readFontResponse(response, controller.signal); if (!bytes) throw new Error();
        const face = new win.FontFace(`DraftAppearanceFont-${id}`, bytes); await face.load();
        if (!active || controller.signal.aborted || frame.current?.contentDocument !== doc) return;
        doc.fonts.add(face); installed.push(face); faces.current.set(id, face); applyFonts();
      } catch { if (active && !controller.signal.aborted) setFontError(true); }
    }));
    return () => { active = false; controller.abort(); for (const face of installed) doc.fonts.delete(face); faces.current.clear(); };
  }, [fontIds, fontToken, frameVersion, applyFonts]);
  // Event delegation edits the actual sample TV elements; it never alters the
  // real television DOM. Repeated guide cards intentionally share one style.
  useEffect(() => {
    const doc = frame.current?.contentDocument; if (!doc) return;
    const style = doc.createElement('style'); style.textContent = '[data-design-element]{cursor:pointer}[data-designer-selected="true"]{outline:3px solid #f4cc70!important;outline-offset:3px}'; doc.head?.appendChild(style);
    let dragging: { id: MovableHomeElement; pointer: number; x: number; y: number; offset: {x: number; y: number}; rect: {left: number; top: number; right: number; bottom: number} } | null = null;
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || latest.current.disabled || busy.current) return;
      const target = event.target as Element | null; const node = target?.closest?.('[data-design-element]') as HTMLElement | null;
      const item = MOVABLE.find(entry => entry.id === node?.dataset.designElement); if (!node || !item) return;
      event.preventDefault(); event.stopImmediatePropagation();
      doc.querySelectorAll('[data-designer-selected]').forEach(element => element.removeAttribute('data-designer-selected'));
      doc.querySelectorAll(`[data-design-element="${item.id}"]`).forEach(element => element.setAttribute('data-designer-selected', 'true'));
      const bounds = node.getBoundingClientRect();
      dragging = { id: item.id, pointer: event.pointerId, x: event.clientX, y: event.clientY, offset: getHomeOffset(latest.current.draft, item.id), rect: { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom } };
      setSelected(item.id); try { node.setPointerCapture(event.pointerId); } catch { /* Some TV browsers lack pointer capture. */ }
    };
    const move = (event: PointerEvent) => {
      if (!dragging || event.pointerId !== dragging.pointer || latest.current.disabled || busy.current) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const state = dragging; const offset = dragHomeOffset(state.offset, state.rect, event.clientX - state.x, event.clientY - state.y, doc.documentElement.clientWidth || 1280, doc.documentElement.clientHeight || 720);
      setDraft(current => setHomeOffset(current, state.id, offset));
    };
    const end = (event: PointerEvent) => { if (dragging?.pointer === event.pointerId) { event.preventDefault(); event.stopImmediatePropagation(); dragging = null; } };
    doc.addEventListener('pointerdown', down, true); doc.addEventListener('pointermove', move, true); doc.addEventListener('pointerup', end, true); doc.addEventListener('pointercancel', end, true);
    return () => { doc.removeEventListener('pointerdown', down, true); doc.removeEventListener('pointermove', move, true); doc.removeEventListener('pointerup', end, true); doc.removeEventListener('pointercancel', end, true); style.remove(); };
  }, [frameVersion]);
  // Preserve a non-null shell when clearing the last visible setting: hidden
  // custom font/image selections must not be mistaken for a full reset.
  const change = (next: TvAppearance | null) => setDraft(next ?? (baseline ? { version: 1, elements: {} } : null));
  const changed = JSON.stringify(draft) !== JSON.stringify(baseline);
  useEffect(() => { onDirtyChange?.(changed); }, [changed, onDirtyChange]);
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!changed || busy.current || disabled) return;
    busy.current = true; setPending(true); setNotice('');
    try {
      const result = await onSave(view.id, { tvAppearance: draft }, { tvAppearance: baseline });
      if (!alive.current) return;
      if (result.view.id !== view.id) throw new Error('Unexpected property');
      const next = result.view.tvAppearance ?? null;
      setBaseline(next); setDraft(next);
      setNotice(result.liveUpdate === 'draft' ? 'Оформление сохранено в черновике. На телевизорах ничего не изменилось.' : result.liveUpdate === 'failed'
        ? 'Оформление сохранено, но отправка обновления ТВ не удалась. Получение на ТВ не подтверждено.'
        : 'Оформление сохранено; обновление запрошено. Получение на ТВ не подтверждено.');
    } catch {
      if (alive.current) setNotice('Не удалось подтвердить сохранение. Ваши изменения остаются в форме; результат записи и возможный конфликт нужно проверить перед повтором.');
    } finally { busy.current = false; if (alive.current) setPending(false); }
  }
  return <section aria-label="Редактор оформления ТВ" className="designer-appearance-layout">
    <div className="designer-card designer-preview-card">
    <div className="designer-card-heading"><span className="designer-eyebrow">ПРЕДПРОСМОТР</span><h2>Оформление экрана</h2>
    <p>Выберите экран и перетащите поддерживаемый элемент образца или настройте размеры и положение справа. Повторяющиеся карточки настраиваются вместе.{!previewFonts && ' Собственные шрифты пока не отображаются.'}</p>{fontError && <p role="status">Не удалось загрузить шрифт в образец; показан запасной.</p>}</div>
    <label className="designer-screen-select">Экран образца <select aria-label="Экран образца оформления" value={screen} onChange={e => { const next = designPreviewScreen(e.target.value); if (next) setScreen(next); }}>
      <option value="home">Главный</option><option value="story">Об отеле</option><option value="guide">Гид</option><option value="guide-detail">Подробности</option><option value="apps">Приложения</option>
    </select></label>
    <div className="designer-zoom" aria-label="Масштаб образца оформления"><button type="button" aria-label="Уменьшить образец оформления" disabled={zoom <= 100} onClick={() => setZoom(v => Math.max(100, v - 25))}>−</button><span>{zoom}%</span><button type="button" aria-label="Увеличить образец оформления" disabled={zoom >= 200} onClick={() => setZoom(v => Math.min(200, v + 25))}>+</button><button type="button" disabled={zoom === 100} onClick={() => setZoom(100)}>По размеру</button></div>
    <div ref={container} className="tv-editor-preview designer-zoom-scroll" style={{ height: `${scale * 720}px` }}><div style={{ width: `${scale * 1280 * zoom / 100}px`, height: `${scale * 720 * zoom / 100}px`, position: 'relative' }}>
      <iframe ref={frame} title="Образец оформления ТВ" src="/admin/design-preview" onLoad={() => { setFrameVersion(version => version + 1); sendPreview(); }} style={{ position: 'absolute', top: 0, left: 0, width: '1280px', height: '720px', border: 0, transform: `scale(${scale * zoom / 100})`, transformOrigin: 'top left' }} />
    </div></div>
    <p className="designer-preview-caption"><span /> Изменения видны до сохранения</p>
    </div>
    <div className="designer-card"><div className="designer-card-heading"><span className="designer-eyebrow">НАСТРОЙКИ</span><h2>Размеры и расположение</h2><p>Откройте нужный раздел, чтобы изменить элементы экрана.</p></div>
    <form className="designer-controls designer-appearance-controls" onSubmit={save}>
      <fieldset disabled={pending || disabled}>
        {[
          { name: 'Главный экран', controls: HOME_SIZE_CONTROLS.slice(0, 8) },
          { name: 'Об отеле', controls: HOME_SIZE_CONTROLS.slice(8, 10) },
          { name: 'Гид и приложения', controls: HOME_SIZE_CONTROLS.slice(10) },
          { name: 'Декоративные элементы', controls: ORNAMENT_CONTROLS },
        ].map(group => <details key={group.name} open={Boolean(expandedGroups[group.name])} onToggle={event => {
          const open = event.currentTarget.open;
          setExpandedGroups(current => Boolean(current[group.name]) === open ? current : { ...current, [group.name]: open });
        }} className="designer-control-group"><summary>{group.name}<span>{expandedGroups[group.name] ? 'Свернуть' : 'Настроить'}</span></summary><div>{group.controls.map(control => <SizeControl key={control.id} control={control} value={draft} change={change} />)}</div></details>)}
        <div className="designer-move-controls"><h3>Положение элементов</h3><label>Элемент для перемещения <select aria-label="Элемент для перемещения" value={selected} onChange={e => {
          const match = MOVABLE.find(item => item.id === e.target.value); if (match) setSelected(match.id);
        }}>{MOVABLE.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        {(['x', 'y'] as const).map(axis => <PositionControl key={axis} axis={axis} selected={selected} value={draft} change={change} />)}</div>
        <div className="designer-save-row"><span>{changed ? 'Есть несохранённые изменения' : 'Нет несохранённых изменений'}</span><button className="designer-primary" type="submit" disabled={!changed}>{pending ? 'Сохранение…' : 'Сохранить оформление'}</button></div>
      </fieldset>
    </form>
    {notice && <p className="designer-notice" role="status">{notice}</p>}
    </div>
  </section>;
}
