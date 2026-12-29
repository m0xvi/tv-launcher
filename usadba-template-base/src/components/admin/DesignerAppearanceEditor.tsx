import { useEffect, useRef, useState } from 'react';
import type { TvAppearance } from '../../../server/tvAppearance';
import { designerSampleMessage, type DesignerPreviewImages, type DesignerPreviewView } from '../../lib/designerSamplePreview';
import { designPreviewScreen, type DesignPreviewScreen } from '../../lib/designPreview';
import { HOME_SIZE_CONTROLS, ORNAMENT_CONTROLS, homeSize, setHomeSize, type HomeSizeControl } from '../../lib/tvAppearanceControls';
import { getHomeOffset, MOVABLE_ELEMENTS, OFFSET_LIMIT, setHomeOffset, type MovableHomeElement } from '../../lib/tvAppearancePosition';

export type DesignerAppearanceSave = (propertyId: string, patch: { tvAppearance: TvAppearance | null }, expected: { tvAppearance: TvAppearance | null }) => Promise<{ view: DesignerPreviewView; liveUpdate: 'requested' | 'failed' }>;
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
export function DesignerAppearanceEditor({ view, onSave, images }: { view: DesignerPreviewView; onSave: DesignerAppearanceSave; images?: DesignerPreviewImages }) {
  return <Editor key={view.id} view={view} onSave={onSave} images={images} />;
}
function Editor({ view, onSave, images }: { view: DesignerPreviewView; onSave: DesignerAppearanceSave; images?: DesignerPreviewImages }) {
  const [baseline, setBaseline] = useState<TvAppearance | null>(() => view.tvAppearance ?? null);
  const [draft, setDraft] = useState<TvAppearance | null>(() => view.tvAppearance ?? null);
  const [screen, setScreen] = useState<DesignPreviewScreen>('home');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({ 'Главный экран': true });
  const [selected, setSelected] = useState<MovableHomeElement>('heading');
  const [notice, setNotice] = useState(''); const [pending, setPending] = useState(false);
  const [scale, setScale] = useState(0); const [zoom, setZoom] = useState(100);
  const container = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null); const alive = useRef(false); const busy = useRef(false);
  const latest = useRef({ view, draft, screen, images }); latest.current = { view, draft, screen, images };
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
      if (event.origin === window.location.origin && event.source === frame.current?.contentWindow && event.data?.type === 'hotel-tv-design-preview-ready') sendPreview();
    };
    window.addEventListener('message', receive); return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => { sendPreview(); }, [view, draft, screen, images]);
  // Preserve a non-null shell when clearing the last visible setting: hidden
  // custom font/image selections must not be mistaken for a full reset.
  const change = (next: TvAppearance | null) => setDraft(next ?? (baseline ? { version: 1, elements: {} } : null));
  const changed = JSON.stringify(draft) !== JSON.stringify(baseline);
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!changed || busy.current) return;
    busy.current = true; setPending(true); setNotice('');
    try {
      const result = await onSave(view.id, { tvAppearance: draft }, { tvAppearance: baseline });
      if (!alive.current) return;
      if (result.view.id !== view.id) throw new Error('Unexpected property');
      const next = result.view.tvAppearance ?? null;
      setBaseline(next); setDraft(next);
      setNotice(result.liveUpdate === 'failed'
        ? 'Оформление сохранено, но отправка обновления ТВ не удалась. Получение на ТВ не подтверждено.'
        : 'Оформление сохранено; обновление запрошено. Получение на ТВ не подтверждено.');
    } catch {
      if (alive.current) setNotice('Не удалось подтвердить сохранение. Ваши изменения остаются в форме; результат записи и возможный конфликт нужно проверить перед повтором.');
    } finally { busy.current = false; if (alive.current) setPending(false); }
  }
  return <section aria-label="Редактор оформления ТВ" className="designer-appearance-layout">
    <div className="designer-card designer-preview-card">
    <div className="designer-card-heading"><span className="designer-eyebrow">ПРЕДПРОСМОТР</span><h2>Оформление экрана</h2>
    <p>Выберите экран и настройте размеры. В образце нет данных гостей; собственные шрифты пока не отображаются.</p></div>
    <label className="designer-screen-select">Экран образца <select aria-label="Экран образца оформления" value={screen} onChange={e => { const next = designPreviewScreen(e.target.value); if (next) setScreen(next); }}>
      <option value="home">Главный</option><option value="story">Об отеле</option><option value="guide">Гид</option><option value="guide-detail">Подробности</option><option value="apps">Приложения</option>
    </select></label>
    <div className="designer-zoom" aria-label="Масштаб образца оформления"><button type="button" aria-label="Уменьшить образец оформления" disabled={zoom <= 100} onClick={() => setZoom(v => Math.max(100, v - 25))}>−</button><span>{zoom}%</span><button type="button" aria-label="Увеличить образец оформления" disabled={zoom >= 200} onClick={() => setZoom(v => Math.min(200, v + 25))}>+</button><button type="button" disabled={zoom === 100} onClick={() => setZoom(100)}>По размеру</button></div>
    <div ref={container} className="tv-editor-preview designer-zoom-scroll" style={{ height: `${scale * 720}px` }}><div style={{ width: `${scale * 1280 * zoom / 100}px`, height: `${scale * 720 * zoom / 100}px`, position: 'relative' }}>
      <iframe ref={frame} title="Образец оформления ТВ" src="/admin/design-preview" onLoad={sendPreview} style={{ position: 'absolute', top: 0, left: 0, width: '1280px', height: '720px', border: 0, transform: `scale(${scale * zoom / 100})`, transformOrigin: 'top left' }} />
    </div></div>
    <p className="designer-preview-caption"><span /> Изменения видны до сохранения</p>
    </div>
    <div className="designer-card"><div className="designer-card-heading"><span className="designer-eyebrow">НАСТРОЙКИ</span><h2>Размеры и расположение</h2><p>Откройте нужный раздел, чтобы изменить элементы экрана.</p></div>
    <form className="designer-controls designer-appearance-controls" onSubmit={save}>
      <fieldset disabled={pending}>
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
