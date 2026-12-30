import { useEffect, useRef, useState } from 'react';
import type { DesignerScene, SceneElement } from '../../../server/designerScene';

// Unmounted candidate: the parent owns draft persistence and resource authorization.
type ImageOption = { id: string; label: string };
type FontOption = { id: string; label: string };
type Props = { value: DesignerScene; onChange: (scene: DesignerScene) => void; images: ImageOption[]; fonts: FontOption[]; loadFont?: (id: string, signal: AbortSignal) => Promise<ArrayBuffer | null> };
const clone = (value: DesignerScene): DesignerScene => JSON.parse(JSON.stringify(value));
const validImage = (id: string) => /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(id);
const validFont = (id: string) => /^font-[0-9a-f]{32}$/.test(id);
const percent = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n * 10) / 10));

export function DesignerSceneEditor({ value, onChange, images, fonts, loadFont }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [fontError, setFontError] = useState(false);
  const [zoom, setZoom] = useState(100);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; pointer: number; startX: number; startY: number; x: number; y: number; width: number; height: number } | null>(null);
  const item = value.elements.find(element => element.id === selected);
  const fontIds = [...new Set(value.elements.map(element => element.fontId).filter((id): id is string => Boolean(id && validFont(id) && fonts.some(font => font.id === id))))].sort().join(',');
  useEffect(() => {
    setFontError(false);
    if (!fontIds || !loadFont) return;
    if (typeof window.FontFace !== 'function' || !document.fonts?.add) { setFontError(true); return; }
    const controller = new AbortController(); let active = true; const installed: FontFace[] = [];
    void Promise.all(fontIds.split(',').map(async id => {
      try {
        const bytes = await loadFont(id, controller.signal);
        if (!bytes || bytes.byteLength > 8 * 1024 * 1024 || bytes.byteLength < 12) throw new Error();
        const face = new window.FontFace(`HotelFont-${id}`, bytes); await face.load();
        if (!active || controller.signal.aborted) return;
        document.fonts.add(face); installed.push(face);
      } catch { if (active && !controller.signal.aborted) setFontError(true); }
    }));
    return () => { active = false; controller.abort(); for (const face of installed) document.fonts.delete(face); };
  }, [fontIds, loadFont]);
  const patch = (id: string, change: Partial<SceneElement>) => onChange({ ...value, elements: value.elements.map(element => element.id === id ? { ...element, ...change } : element) });
  function add(kind: SceneElement['kind']) {
    if (value.elements.length >= 200) return;
    const id = `element-${crypto.randomUUID()}`;
    const next: SceneElement = { id, kind, x: 10, y: 10, width: 30, height: 15, visible: true, z: Math.min(999, Math.max(0, ...value.elements.map(e => e.z)) + 1), ...(kind === 'text' ? { text: 'Новый текст', fontSize: 36, color: '#ffffff' } : {}) };
    onChange({ ...value, elements: [...value.elements, next] }); setSelected(id);
  }
  function move(event: React.PointerEvent<HTMLDivElement>) {
    const state = drag.current; const rect = frame.current?.getBoundingClientRect();
    if (!state || state.pointer !== event.pointerId || !rect || !rect.width || !rect.height) return;
    patch(state.id, { x: percent(state.x + (event.clientX - state.startX) * 100 / rect.width, 100 - state.width), y: percent(state.y + (event.clientY - state.startY) * 100 / rect.height, 100 - state.height) });
  }
  function numeric(field: 'x' | 'y' | 'width' | 'height' | 'fontSize', number: number) {
    if (!item || !Number.isFinite(number)) return;
    if (field === 'fontSize') { patch(item.id, { fontSize: Math.min(300, Math.max(8, number)) }); return; }
    if (field === 'width') patch(item.id, { width: Math.max(.1, percent(number, 100 - item.x)) });
    else if (field === 'height') patch(item.id, { height: Math.max(.1, percent(number, 100 - item.y)) });
    else patch(item.id, { [field]: percent(number, field === 'x' ? 100 - item.width : 100 - item.height) });
  }
  return <section aria-label="Визуальный редактор сцены" className="designer-scene-editor">
    <div className="designer-card designer-scene-stage"><div className="designer-card-heading"><span className="designer-eyebrow">ВИЗУАЛЬНЫЙ РЕДАКТОР</span><h2>Экран</h2><p>Выберите элемент или перетащите его мышью. Изменения относятся к черновику.</p></div>
      {fontError && <p role="status" className="designer-notice">Не удалось загрузить один из шрифтов в образец; показан запасной.</p>}
      <div className="designer-zoom"><button type="button" disabled={zoom <= 100} onClick={() => setZoom(z => Math.max(100, z - 25))}>−</button><span>{zoom}%</span><button type="button" disabled={zoom >= 200} onClick={() => setZoom(z => Math.min(200, z + 25))}>+</button><button type="button" disabled={zoom === 100} onClick={() => setZoom(100)}>По размеру</button></div>
      <div className="designer-scene-scroll"><div ref={frame} aria-label="Холст экрана" className="designer-scene-canvas" style={{ width: `${zoom}%` }} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        {value.elements.filter(element => element.visible).map(element => <div key={element.id} role="button" tabIndex={0} aria-label={`Выбрать ${element.text || element.id}`} aria-pressed={selected === element.id} className="designer-scene-element" style={{ left: `${element.x}%`, top: `${element.y}%`, width: `${element.width}%`, height: `${element.height}%`, zIndex: element.z, backgroundColor: element.background || 'transparent', color: element.color || '#ffffff', fontFamily: element.fontId && validFont(element.fontId) && fonts.some(font => font.id === element.fontId) ? `"HotelFont-${element.fontId}", sans-serif` : undefined, fontSize: element.fontSize ? `${element.fontSize / 12.8}cqw` : undefined }} onClick={() => setSelected(element.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(element.id); } }} onPointerDown={e => {
          if (e.button !== 0) return; setSelected(element.id); e.preventDefault();
          drag.current = { id: element.id, pointer: e.pointerId, startX: e.clientX, startY: e.clientY, x: element.x, y: element.y, width: element.width, height: element.height };
          frame.current?.setPointerCapture(e.pointerId);
        }}>
          {element.imageId && validImage(element.imageId) && images.some(image => image.id === element.imageId) && <img src={`/api/media/${element.imageId}`} alt="" draggable={false} />}
          {element.kind === 'text' && <span>{element.text}</span>}
        </div>)}
      </div></div>
      <div className="designer-scene-add"><button type="button" onClick={() => add('text')}>Добавить текст</button><button type="button" onClick={() => add('image')}>Добавить изображение</button><button type="button" onClick={() => add('block')}>Добавить блок</button></div>
    </div>
    <div className="designer-card designer-controls designer-scene-properties"><div className="designer-card-heading"><span className="designer-eyebrow">ЭЛЕМЕНТЫ</span><h2>Свойства</h2></div>
      <label>Список элементов<select aria-label="Выбрать элемент из списка" value={selected ?? ''} onChange={e => setSelected(e.target.value || null)}><option value="">Выберите элемент</option>{value.elements.map((element, i) => <option key={element.id} value={element.id}>{element.text?.slice(0, 40) || `${element.kind === 'image' ? 'Изображение' : element.kind === 'text' ? 'Текст' : 'Блок'} ${i + 1}`}{element.visible ? '' : ' · скрыт'}</option>)}</select></label>
      {item ? <>
        <label><span>Показывать элемент</span><input type="checkbox" checked={item.visible} onChange={e => patch(item.id, { visible: e.target.checked })} /></label>
        {item.kind === 'text' && <><label>Содержимое<textarea aria-label="Содержимое элемента" value={item.text ?? ''} maxLength={4000} onChange={e => patch(item.id, { text: e.target.value })} /></label><label>Шрифт<select aria-label="Шрифт элемента" value={item.fontId ?? ''} onChange={e => patch(item.id, { fontId: e.target.value || null })}><option value="">Встроенный</option>{fonts.filter(font => validFont(font.id)).map(font => <option key={font.id} value={font.id}>{font.label}</option>)}</select></label><label>Размер шрифта<input aria-label="Размер шрифта элемента" type="number" min={8} max={300} value={item.fontSize ?? 36} onChange={e => numeric('fontSize', e.target.valueAsNumber)} /></label><label>Цвет текста<input aria-label="Цвет текста элемента" type="color" value={item.color ?? '#ffffff'} onChange={e => patch(item.id, { color: e.target.value })} /></label></>}
        <label>Изображение<select aria-label="Изображение элемента" value={item.imageId ?? ''} onChange={e => patch(item.id, { imageId: e.target.value || null })}><option value="">Нет изображения</option>{images.filter(image => validImage(image.id)).map(image => <option key={image.id} value={image.id}>{image.label}</option>)}</select></label>
        <label>Цвет фона<input aria-label="Цвет фона элемента" type="color" value={item.background ?? '#000000'} onChange={e => patch(item.id, { background: e.target.value })} /></label><button type="button" onClick={() => patch(item.id, { background: null })}>Прозрачный фон</button>
        {(['x', 'y', 'width', 'height'] as const).map(field => <label key={field}>{({ x: 'Слева, %', y: 'Сверху, %', width: 'Ширина, %', height: 'Высота, %' })[field]}<input type="number" min={field === 'width' || field === 'height' ? 0.1 : 0} max={100} step={0.1} value={item[field]} onChange={e => numeric(field, e.target.valueAsNumber)} /></label>)}
        <label>Порядок слоя<input type="number" min={0} max={999} step={1} value={item.z} onChange={e => { if (Number.isInteger(e.target.valueAsNumber)) patch(item.id, { z: Math.max(0, Math.min(999, e.target.valueAsNumber)) }); }} /></label>
        <button type="button" onClick={() => { if (window.confirm('Удалить элемент из черновика?')) { const next = clone(value); next.elements = next.elements.filter(element => element.id !== item.id); onChange(next); setSelected(null); } }}>Удалить элемент</button>
      </> : <p>Выберите элемент на экране или в списке.</p>}
    </div>
  </section>;
}
