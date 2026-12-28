import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Property } from '../../../server/types';
import { TV_FONT_ID, type TvAppearance } from '../../../server/tvAppearance';
import { fetchAdminFontBytes } from '../../lib/api';
import { designPreviewScreen, previewMessage, type DesignPreviewScreen } from '../../lib/designPreview';
import { HOME_SIZE_CONTROLS, homeSize, setHomeSize, tvBodyFont, tvDisplayFontFallback, type HomeSizeControl } from '../../lib/tvAppearanceControls';
import { dragHomeOffset, getHomeOffset, MOVABLE_HOME_ELEMENTS, MOVABLE_STORY_ELEMENTS, MOVABLE_GUIDE_SHARED, MOVABLE_GUIDE_CARDS, MOVABLE_GUIDE_DETAIL, MOVABLE_GUIDE_APPS, MOVABLE_ELEMENTS, OFFSET_LIMIT, setHomeOffset, type MovableHomeElement } from '../../lib/tvAppearancePosition';

const PREVIEW_WIDTH = 1280;
const PREVIEW_HEIGHT = 720;
type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
type Boxes = Partial<Record<MovableHomeElement, Box>>;
type Drag = { id: MovableHomeElement; kind: 'move' | 'resize'; startX: number; startY: number; scale: number; rect: Box; appearance: TvAppearance | null; firstWidth?: number; firstHeight?: number; wifiBase?: number; firstFont?: number; baseWidth?: number; baseHeight?: number };
const control = (id: HomeSizeControl['id']) => HOME_SIZE_CONTROLS.find(item => item.id === id)!;
const TEXT_SIZE_CONTROL: Partial<Record<MovableHomeElement, HomeSizeControl['id']>> = {
  heading: 'heading-size', text: 'text-size', clock: 'clock-size', storyHeading: 'story-heading-size', storyText: 'story-text-size',
  guideHeading: 'guide-heading-size', guideTab: 'guide-tab-size', guideCardTitle: 'guide-card-title-size', guideCardText: 'guide-card-text-size',
  guideDetailHeading: 'guide-detail-heading-size', guideDetailText: 'guide-detail-text-size', guideAppsText: 'guide-apps-text-size',
};
const sizeOnly = (id: MovableHomeElement) => id === 'guideCard' || id === 'guideAppTile' || id === 'guidePanel';
const roundSize = (value: number, c: HomeSizeControl) => Math.max(c.min, Math.min(c.max, Math.round((value - c.min) / c.step) * c.step + c.min));

function PositionInput({ id, axis, value, onChange }: { id: MovableHomeElement; axis: 'x' | 'y'; value: TvAppearance | null; onChange: (next: TvAppearance | null) => void }) {
  const offset = getHomeOffset(value, id);
  const number = offset[axis];
  const [draft, setDraft] = useState(String(number));
  useEffect(() => setDraft(String(number)), [number, id]);
  return <label className="flex items-center gap-2 text-xs">
    {axis === 'x' ? 'Сдвиг по горизонтали' : 'Сдвиг по вертикали'}
    <input type="number" aria-label={axis === 'x' ? 'Сдвиг по горизонтали' : 'Сдвиг по вертикали'} className="w-20 rounded border border-white/20 bg-neutral-950 px-2 py-1" min={-OFFSET_LIMIT} max={OFFSET_LIMIT} step="0.1" required value={draft} onChange={e => {
      setDraft(e.target.value);
      if (e.target.validity.valid && Number.isFinite(e.target.valueAsNumber)) onChange(setHomeOffset(value, id, { ...offset, [axis]: e.target.valueAsNumber }));
    }} />
    <span>% экрана</span>
  </label>;
}

export function AppearancePreview({ property, value, onChange }: { property: Property; value: TvAppearance | null; onChange: (next: TvAppearance | null) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0);
  const [boxes, setBoxes] = useState<Boxes>({});
  const [screen, setScreen] = useState<DesignPreviewScreen>('home');
  const [selected, setSelected] = useState<MovableHomeElement>('heading');
  const [frameVersion, setFrameVersion] = useState(0);
  const [fontPreviewError, setFontPreviewError] = useState(false);
  const previewFaces = useRef(new Map<string, FontFace>());
  const drag = useRef<Drag | null>(null);
  const remeasureTimer = useRef<number | null>(null);
  const latest = useRef({ property, value, onChange, screen });
  latest.current = { property, value, onChange, screen };

  const measure = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    const next: Boxes = {};
    for (const element of MOVABLE_ELEMENTS) {
      const node = doc.querySelector(`[data-design-element="${element.id}"]`);
      if (!node) continue;
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) next[element.id] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    }
    setBoxes(next);
  }, []);
  // The parent fetches authorized bytes and installs faces only inside its own same-origin
  // preview document; no admin token, device token or guest data is sent to the frame.
  const applyPreviewFonts = useCallback(() => {
    const node = frame.current?.contentDocument?.querySelector<HTMLElement>('.usadba-tv');
    if (!node) return;
    const { value: current, property: currentProperty } = latest.current;
    const bodyId = current?.customFonts?.body;
    const displayId = current?.customFonts?.display;
    const body = bodyId && previewFaces.current.has(bodyId) ? `HotelFont-${bodyId}` : undefined;
    const display = displayId && previewFaces.current.has(displayId) ? `HotelFont-${displayId}` : undefined;
    node.style.fontFamily = body ? `"${body}", ${tvBodyFont(current)}` : tvBodyFont(current);
    if (display) {
      node.dataset.customDisplay = 'true';
      node.style.setProperty('--tv-custom-display-font', `"${display}", ${tvDisplayFontFallback(current, currentProperty.fontTheme)}`);
    } else {
      delete node.dataset.customDisplay;
      node.style.removeProperty('--tv-custom-display-font');
    }
  }, []);
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    const view = frame.current?.contentWindow;
    const ids = [...new Set([value?.customFonts?.body, value?.customFonts?.display].filter((id): id is string => typeof id === 'string' && TV_FONT_ID.test(id)))];
    setFontPreviewError(false);
    applyPreviewFonts();
    if (!ids.length || !doc || !view) return;
    const PreviewFontFace = (view as Window & typeof globalThis).FontFace;
    if (typeof PreviewFontFace !== 'function' || !doc.fonts?.add) { setFontPreviewError(true); return; }
    const controller = new AbortController();
    let active = true;
    const installed: FontFace[] = [];
    const timer = window.setTimeout(() => { controller.abort(); if (active) setFontPreviewError(true); }, 10_000);
    void Promise.all(ids.map(async id => {
      const data = await fetchAdminFontBytes(property.id, id, controller.signal);
      if (!active || controller.signal.aborted) return;
      if (!data) { setFontPreviewError(true); return; }
      try {
        const font = new PreviewFontFace(`HotelFont-${id}`, data);
        await font.load();
        if (!active || controller.signal.aborted || frame.current?.contentDocument !== doc) return;
        doc.fonts.add(font); installed.push(font); previewFaces.current.set(id, font);
        applyPreviewFonts();
        window.requestAnimationFrame(() => window.requestAnimationFrame(measure));
      } catch { if (active) setFontPreviewError(true); }
    })).finally(() => window.clearTimeout(timer));
    return () => {
      active = false; controller.abort(); window.clearTimeout(timer);
      for (const font of installed) doc.fonts.delete(font);
      previewFaces.current.clear(); applyPreviewFonts();
    };
  }, [property.id, value?.customFonts?.body, value?.customFonts?.display, frameVersion, applyPreviewFonts, measure]);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const resize = () => setScale(element.clientWidth / PREVIEW_WIDTH);
    resize();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'hotel-tv-design-preview-ready') frame.current?.contentWindow?.postMessage(previewMessage(latest.current.property, latest.current.value, latest.current.screen), window.location.origin);
      if (event.data?.type === 'hotel-tv-design-preview-updated') {
        window.requestAnimationFrame(() => { applyPreviewFonts(); window.requestAnimationFrame(measure); });
        if (remeasureTimer.current !== null) window.clearTimeout(remeasureTimer.current);
        remeasureTimer.current = window.setTimeout(measure, 1000);
      }
    };
    window.addEventListener('message', receive);
    return () => { window.removeEventListener('message', receive); if (remeasureTimer.current !== null) window.clearTimeout(remeasureTimer.current); };
  }, [measure, applyPreviewFonts]);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(previewMessage(property, value, screen), window.location.origin);
  }, [property, value, screen]);

  function begin(event: React.PointerEvent<HTMLButtonElement>, id: MovableHomeElement, kind: Drag['kind']) {
    if (event.button !== 0 || !boxes[id] || !scale) return;
    event.preventDefault();
    setSelected(id);
    if (kind === 'move' && sizeOnly(id)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = boxes[id]!;
    const record: Drag = { id, kind, startX: event.clientX, startY: event.clientY, scale, rect, appearance: latest.current.value };
    if (kind === 'resize' && sizeOnly(id)) {
      const width = homeSize(record.appearance, id === 'guideCard' ? 'guide-card-width' : id === 'guidePanel' ? 'guide-panel-width' : 'guide-app-width') ?? 100;
      const height = homeSize(record.appearance, id === 'guideCard' ? 'guide-card-height' : id === 'guidePanel' ? 'guide-panel-height' : 'guide-app-height') ?? 100;
      record.baseWidth = rect.width / (width / 100);
      record.baseHeight = rect.height / (height / 100);
    }
    if (kind === 'resize' && id === 'sidebar') {
      const first = frame.current?.contentDocument?.querySelector('[data-testid="side-nav-home"]')?.getBoundingClientRect();
      record.firstWidth = first?.width;
      record.firstHeight = first?.height;
    }
    if (kind === 'resize' && TEXT_SIZE_CONTROL[id]) {
      const doc = frame.current?.contentDocument;
      const target = doc?.querySelector(id === 'clock' ? '[data-design-element="clock"] > div:first-child' : `[data-design-element="${id}"]`);
      const font = target && frame.current?.contentWindow?.getComputedStyle(target).fontSize;
      const parsed = font ? Number.parseFloat(font) : NaN;
      record.firstFont = Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    }
    if (kind === 'resize' && id === 'wifi') {
      const currentWidth = homeSize(record.appearance, 'wifi-width') ?? 100;
      record.wifiBase = rect.width / (currentWidth / 100);
    }
    drag.current = record;
  }
  function move(event: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = (event.clientX - d.startX) / d.scale;
    const dy = (event.clientY - d.startY) / d.scale;
    if (d.kind === 'move') {
      const offset = dragHomeOffset(getHomeOffset(d.appearance, d.id), d.rect, dx, dy, PREVIEW_WIDTH, PREVIEW_HEIGHT);
      latest.current.onChange(setHomeOffset(d.appearance, d.id, offset));
      return;
    }
    let next = d.appearance;
    if (d.id === 'logo') {
      next = setHomeSize(next, control('logo-width'), roundSize((d.rect.width + dx) * 100 / PREVIEW_WIDTH, control('logo-width')));
      next = setHomeSize(next, control('logo-height'), roundSize((d.rect.height + dy) * 100 / PREVIEW_HEIGHT, control('logo-height')));
    } else if (d.id === 'sidebar' && d.firstWidth && d.firstHeight) {
      next = setHomeSize(next, control('button-width'), roundSize((d.firstWidth + dx) * 100 / PREVIEW_WIDTH, control('button-width')));
      next = setHomeSize(next, control('button-height'), roundSize((d.firstHeight + dy / 6) * 100 / PREVIEW_HEIGHT, control('button-height')));
    } else if (d.id === 'wifi' && d.wifiBase) {
      next = setHomeSize(next, control('wifi-width'), roundSize((d.rect.width + dx) * 100 / d.wifiBase, control('wifi-width')));
    } else if (sizeOnly(d.id) && d.baseWidth && d.baseHeight) {
      const width = control(d.id === 'guideCard' ? 'guide-card-width' : d.id === 'guidePanel' ? 'guide-panel-width' : 'guide-app-width');
      const height = control(d.id === 'guideCard' ? 'guide-card-height' : d.id === 'guidePanel' ? 'guide-panel-height' : 'guide-app-height');
      next = setHomeSize(next, width, roundSize((d.rect.width + dx) * 100 / d.baseWidth, width));
      next = setHomeSize(next, height, roundSize((d.rect.height + dy) * 100 / d.baseHeight, height));
    } else if (TEXT_SIZE_CONTROL[d.id] && d.firstFont) {
      const fontControl = control(TEXT_SIZE_CONTROL[d.id]!);
      next = setHomeSize(next, fontControl, roundSize(d.firstFont + dy, fontControl));
    }
    latest.current.onChange(next);
  }
  const finish = () => { drag.current = null; };
  const elements = screen === 'home' ? MOVABLE_HOME_ELEMENTS : screen === 'story' ? MOVABLE_STORY_ELEMENTS : screen === 'guide' ? [...MOVABLE_GUIDE_SHARED, ...MOVABLE_GUIDE_CARDS] : screen === 'guide-detail' ? [...MOVABLE_GUIDE_SHARED, ...MOVABLE_GUIDE_DETAIL] : [...MOVABLE_GUIDE_SHARED, ...MOVABLE_GUIDE_APPS];
  const canResize = MOVABLE_ELEMENTS.some(item => item.id === selected);
  const selectedBox = boxes[selected];
  const isTile = sizeOnly(selected);
  return <section aria-label="Предпросмотр оформления" className="space-y-2">
    <div className="tv-editor-preview-screen space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
    <h4 className="font-semibold">Предпросмотр экранов ТВ</h4>
    <label className="block text-sm">Экран <select aria-label="Экран предпросмотра" value={screen} className="ml-2 rounded bg-neutral-950 px-2 py-1" onChange={e => { const next = designPreviewScreen(e.target.value) ?? 'home'; setScreen(next); setSelected(next === 'home' ? 'heading' : next === 'story' ? 'storyHeading' : 'guideHeading'); setBoxes({}); drag.current = null; }}><option value="home">Главный экран</option><option value="story">Страница об отеле</option><option value="guide">Гид: карточки</option><option value="guide-detail">Гид: подробности</option><option value="apps">Приложения</option></select></label>
    </div>
    <div ref={container} className="tv-editor-canvas relative w-full overflow-hidden rounded-md border border-white/20 bg-[#172019]" style={{ aspectRatio: '16 / 9' }}>
      <iframe ref={frame} title="Предпросмотр оформления экрана ТВ" src="/admin/design-preview" onLoad={() => { setFrameVersion(n => n + 1); frame.current?.contentWindow?.postMessage({ type: 'hotel-tv-design-preview-hello' }, window.location.origin); }} tabIndex={-1} aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 border-0" style={{ width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT, transform: `scale(${scale})`, transformOrigin: 'top left' }} />
      {elements.map(item => {
        const r = boxes[item.id];
        if (!r) return null;
        return <button key={item.id} type="button" aria-label={`${sizeOnly(item.id) ? 'Выбрать' : 'Переместить'}: ${item.label}`} title={`${sizeOnly(item.id) ? 'Выбрать' : 'Переместить'}: ${item.label}`} onPointerDown={e => begin(e, item.id, 'move')} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onClick={() => setSelected(item.id)}
          className={`absolute ${sizeOnly(item.id) ? 'cursor-pointer' : 'cursor-move'} border-2 focus:outline-none focus:ring-2 focus:ring-white ${selected === item.id ? 'border-amber-300 bg-amber-300/10' : 'border-transparent hover:border-white/70'}`}
          style={{ left: `${r.left / PREVIEW_WIDTH * 100}%`, top: `${r.top / PREVIEW_HEIGHT * 100}%`, width: `${r.width / PREVIEW_WIDTH * 100}%`, height: `${r.height / PREVIEW_HEIGHT * 100}%`, touchAction: 'none' }} />;
      })}
      {elements.length > 0 && canResize && selectedBox && <button type="button" aria-label="Изменить размер выбранного элемента" title="Изменить размер" onPointerDown={e => begin(e, selected, 'resize')} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
        className="absolute z-10 h-4 w-4 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize rounded-sm border border-black bg-amber-300 focus:ring-2 focus:ring-white"
        style={{ left: `${selectedBox.right / PREVIEW_WIDTH * 100}%`, top: `${selectedBox.bottom / PREVIEW_HEIGHT * 100}%`, touchAction: 'none' }} />}
    </div>
    </div>
    <p className="tv-editor-preview-hint text-xs text-white/70">{screen === 'home' ? 'Вид 1280×720. Перетаскивайте рамки и тяните угол для изменения размера. У текста и часов угол меняет размер шрифта. Данные Wi-Fi и погоды примерные.' : screen === 'story' ? 'Вид 1280×720. Перетаскивайте рамки; угол меняет размер шрифта. Текст — пример на основе приветственного сообщения.' : 'Вид 1280×720. Тяните угол для размера; текст также можно перемещать. Размер карточек ограничен ячейками сетки. Изменения общие для однотипных элементов. Данные демонстрационные.'}</p>
    {fontPreviewError && <p role="status" className="text-xs text-amber-200">Собственный шрифт не удалось показать в предпросмотре; используется встроенный запасной.</p>}
    {elements.length > 0 && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/15 p-3">
      <label className="text-xs">Элемент <select aria-label="Выбранный элемент" value={selected} onChange={e => setSelected(e.target.value as MovableHomeElement)} className="ml-1 rounded bg-neutral-950 px-2 py-1">{elements.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      {isTile ? <span className="text-xs text-white/70">Меняется размер, но не положение элемента.</span> : <>
        <PositionInput id={selected} axis="x" value={value} onChange={onChange} />
        <PositionInput id={selected} axis="y" value={value} onChange={onChange} />
        <button type="button" onClick={() => onChange(setHomeOffset(value, selected, { x: 0, y: 0 }))} className="rounded border border-white/20 px-2 py-1 text-xs">Сбросить положение</button>
      </>}
    </div>}
    <p className="text-xs text-amber-200/80">Перекрытия и читаемость после перемещения нужно проверить; на других разрешениях расположение может отличаться. До сохранения реальные ТВ не меняются.</p>
  </section>;
}
