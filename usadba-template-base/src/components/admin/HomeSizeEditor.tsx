import { Fragment, useEffect, useState } from 'react';
import { BUILTIN_TV_FONTS, type BuiltinTvFont, type OrnamentCorner, type TvAppearance } from '../../../server/tvAppearance';
import type { Property } from '../../../server/types';
import { AppearancePreview } from './AppearancePreview';
import { FontEditor } from './FontEditor';
import { HOME_SIZE_CONTROLS, ORNAMENT_CONTROLS, homeSize, setHomeSize, setOrnamentStyle, setOrnamentCorner, setOrnamentImage, setBuiltinTvFont, type HomeSizeControl } from '../../lib/tvAppearanceControls';

function SizeField({ control, value, onChange }: { control: HomeSizeControl; value: TvAppearance | null; onChange: (next: TvAppearance | null) => void }) {
  const selected = value?.elements?.[control.element]?.[control.field];
  const display = typeof selected === 'number' && selected >= control.min && selected <= control.max ? selected : control.fallback;
  const [draft, setDraft] = useState(String(display));
  useEffect(() => { setDraft(String(display)); }, [display]);
  const id = `tv-size-${control.id}`;
  return <div className="rounded-xl border border-white/15 bg-black/20 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={id} className="text-sm font-medium">{control.label}</label>
      <span className="text-xs text-white/60">{selected === undefined ? 'Исходный размер' : `${display} ${control.unit}`}</span>
    </div>
    <div className="mt-2 flex items-center gap-3">
      <input id={id} aria-label={`${control.label}, ползунок`} className="min-w-0 flex-1" type="range" min={control.min} max={control.max} step={control.step} value={display} onChange={e => onChange(setHomeSize(value, control, Number(e.target.value)))} />
      <input aria-label={`${control.label}, число`} className="w-20 rounded border border-white/20 bg-neutral-950 px-2 py-1" type="number" min={control.min} max={control.max} step={control.step} required value={draft} onChange={e => { setDraft(e.target.value); const n = e.target.valueAsNumber; if (e.target.validity.valid && Number.isFinite(n)) onChange(setHomeSize(value, control, n)); }} />
      <button type="button" onClick={() => { setDraft(String(control.fallback)); onChange(setHomeSize(value, control, null)); }} className="rounded border border-white/20 px-2 py-1 text-xs">Сброс</button>
    </div>
  </div>;
}


const CORNER_LABELS = [
  { id: 'top-left', label: 'Верхний левый' }, { id: 'top-right', label: 'Верхний правый' },
  { id: 'bottom-left', label: 'Нижний левый' }, { id: 'bottom-right', label: 'Нижний правый' },
] as const;
function CornerField({ corner, control, value, onChange }: { corner: OrnamentCorner; control: typeof ORNAMENT_CONTROLS[number]; value: TvAppearance | null; onChange: (next: TvAppearance | null) => void }) {
  const field = control.field as 'width' | 'x' | 'y';
  const chosen = value?.ornamentCorners?.[corner]?.[field];
  const display = chosen ?? homeSize(value, control.id) ?? control.fallback;
  const [draft, setDraft] = useState(String(display));
  useEffect(() => setDraft(String(display)), [display, corner]);
  const label = `${control.label} — выбранный угол`;
  return <div className="rounded-xl border border-white/15 bg-black/20 p-3">
    <div className="flex justify-between gap-2"><label htmlFor={`corner-${field}`} className="text-sm">{label}</label><span className="text-xs text-white/60">{chosen === undefined ? 'Общее значение' : `${display} ${control.unit}`}</span></div>
    <div className="mt-2 flex items-center gap-3">
      <input id={`corner-${field}`} aria-label={`${label}, ползунок`} className="min-w-0 flex-1" type="range" min={control.min} max={control.max} step={control.step} value={display} onChange={e => onChange(setOrnamentCorner(value, corner, field, Number(e.target.value)))} />
      <input aria-label={`${label}, число`} className="w-20 rounded border border-white/20 bg-neutral-950 px-2 py-1" type="number" min={control.min} max={control.max} step={control.step} required value={draft} onChange={e => { setDraft(e.target.value); if (e.target.validity.valid && Number.isFinite(e.target.valueAsNumber)) onChange(setOrnamentCorner(value, corner, field, e.target.valueAsNumber)); }} />
      <button type="button" onClick={() => onChange(setOrnamentCorner(value, corner, field, null))} className="rounded border border-white/20 px-2 py-1 text-xs">Общее</button>
    </div>
  </div>;
}

function CornerEditor({ value, onChange }: { value: TvAppearance | null; onChange: (next: TvAppearance | null) => void }) {
  const [corner, setCorner] = useState<OrnamentCorner>('top-left');
  return <fieldset className="space-y-3 rounded-xl border border-white/15 p-3">
    <legend className="px-1 text-sm font-semibold">Отдельный угол</legend>
    <label className="text-sm">Выберите угол <select aria-label="Выберите угол" className="ml-2 rounded bg-neutral-950 px-2 py-1" value={corner} onChange={e => { const item = CORNER_LABELS.find(c => c.id === e.target.value); if (item) setCorner(item.id); }}>{CORNER_LABELS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value?.ornamentCorners?.[corner]?.visible !== false} onChange={e => onChange(setOrnamentCorner(value, corner, 'visible', e.target.checked))} /> Показывать выбранный угол</label>
    <p className="text-xs text-white/60">Настройки выбранного угла заменяют общие. Кнопка «Общее» возвращает общий размер или отступ. Вариант «Без завитков» скрывает все углы.</p>
    {ORNAMENT_CONTROLS.map(control => <CornerField key={control.id} corner={corner} control={control} value={value} onChange={onChange} />)}
  </fieldset>;
}

export function HomeSizeEditor({ property, value, onChange, onUploadOrnament, uploadingOrnament = false, onFontBusyChange }: { property: Property; value: TvAppearance | null; onChange: (next: TvAppearance | null) => void; onUploadOrnament?: (file: File) => void; uploadingOrnament?: boolean; onFontBusyChange?: (busy: boolean) => void }) {
  const [pendingReset, setPendingReset] = useState<'default' | 'saved' | null>(null);
  return <section aria-label="Размеры экранов ТВ" className="space-y-4">
    <div>
      <h3 className="text-lg font-semibold">Размеры экранов ТВ</h3>
      <p className="mt-1 text-sm text-white/70">Изменения применяются ко всем ТВ отеля после сохранения. Существующий вид сохраняется, пока вы не изменили настройку. Поддерживаются перечисленные элементы главного экрана, гида и страницы об отеле.</p>
    </div>
    <div className="tv-editor-layout">
      <div className="tv-editor-preview" data-testid="sticky-appearance-preview">
        <AppearancePreview property={property} value={value} onChange={onChange} />
      </div>
      <div className="tv-editor-controls space-y-4">
    <div className="space-y-2 rounded-xl border border-white/15 bg-black/20 p-3">
      <h4 className="text-sm font-semibold">Сброс настроек редактора</h4>
      <p className="text-xs text-white/70">Сброс затрагивает размеры, расположение, встроенные и собственные шрифты и настройки завитков в этом редакторе. Тема бренда, текст, Wi-Fi и другие настройки не меняются; загруженные файлы не удаляются с сервера.</p>
      {pendingReset === null ? <div className="flex flex-wrap gap-2">
        <button type="button" disabled={uploadingOrnament} onClick={() => setPendingReset('default')} className="rounded border border-white/20 px-3 py-2 text-sm disabled:opacity-50">Сбросить настройки редактора</button>
        <button type="button" disabled={uploadingOrnament} onClick={() => setPendingReset('saved')} className="rounded border border-white/20 px-3 py-2 text-sm disabled:opacity-50">Вернуть сохранённые настройки редактора</button>
      </div> : <div role="group" aria-label="Подтверждение сброса редактора" className="space-y-2">
        <p className="text-sm text-amber-200">{pendingReset === 'default' ? 'Вернуть исходные настройки редактора?' : 'Отменить все несохранённые настройки редактора и вернуть сохранённые?'}</p>
        <p className="text-xs text-white/70">Это изменит предпросмотр. Настройки ТВ изменятся только после нажатия «Сохранить настройки».</p>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={uploadingOrnament} onClick={() => { onChange(pendingReset === 'default' ? null : property.tvAppearance ?? null); setPendingReset(null); }} className="rounded border border-amber-300/60 px-3 py-2 text-sm disabled:opacity-50">Подтвердить сброс редактора</button><button type="button" onClick={() => setPendingReset(null)} className="rounded border border-white/20 px-3 py-2 text-sm">Отменить сброс</button></div>
      </div>}
    </div>
    <h4 className="border-b border-white/10 pb-2 font-semibold text-amber-200">Встроенные шрифты</h4>
    <p className="text-xs text-white/60">Основной шрифт используется для обычного текста и кнопок, декоративный — для заголовков и текста с засечками на главном экране и в гиде. Наклон и межбуквенные интервалы задаёт общая тема. Plus Jakarta Sans для обычной кириллицы использует резервный Inter.</p>
    {(['body', 'display'] as const).map(group => <label key={group} className="block text-sm">{group === 'body' ? 'Основной текст и кнопки' : 'Декоративный текст и заголовки'}
      <select aria-label={group === 'body' ? 'Шрифт основного текста' : 'Шрифт декоративного текста'} className="ml-2 rounded bg-neutral-950 px-2 py-1" value={value?.fonts?.[group] ?? 'default'} onChange={e => {
        const font = e.target.value;
        if (font === 'default' || BUILTIN_TV_FONTS.includes(font as BuiltinTvFont)) onChange(setBuiltinTvFont(value, group, font === 'default' ? null : font as BuiltinTvFont));
      }}>
        <option value="default">По теме (исходный)</option><option value="inter">Inter</option><option value="jakarta">Plus Jakarta Sans / Inter</option><option value="georgia">Georgia / системный с засечками</option><option value="system">Системный без засечек</option>
      </select>
    </label>)}
    <FontEditor property={property} value={value} onChange={onChange} busy={uploadingOrnament} onBusyChange={onFontBusyChange} />
    {HOME_SIZE_CONTROLS.map((control, index) => <Fragment key={control.id}>
      {index === 0 && <h4 className="border-b border-white/10 pb-2 font-semibold text-amber-200">Главный экран</h4>}
      {index === 8 && <h4 className="border-b border-white/10 pb-2 font-semibold text-amber-200">Страница об отеле</h4>}
      {index === 10 && <h4 className="border-b border-white/10 pb-2 font-semibold text-amber-200">Гид и приложения</h4>}
      <SizeField control={control} value={value} onChange={onChange} />
    </Fragment>)}
    <h4 className="border-b border-white/10 pb-2 font-semibold text-amber-200">Угловые завитки главного экрана</h4>
    <label htmlFor="tv-ornament-style" className="block text-sm font-medium">Вариант завитков</label>
    <select id="tv-ornament-style" className="rounded border border-white/20 bg-neutral-950 px-3 py-2" value={value?.ornamentStyle ?? 'default'} onChange={e => {
      const style = e.target.value;
      if (style === 'default' || style === 'classic' || style === 'simple' || style === 'none' || style === 'custom') onChange(setOrnamentStyle(value, style === 'default' ? undefined : style));
    }}>
      <option value="default">Исходный</option><option value="classic">Классический</option><option value="simple">Сдержанный</option><option value="none">Без завитков</option><option value="custom" disabled={!value?.ornamentImageId}>Собственный рисунок</option>
    </select>
    <label className="inline-flex cursor-pointer rounded border border-white/20 px-3 py-2 text-sm">{uploadingOrnament ? 'Загрузка…' : 'Загрузить собственный завиток'}
      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={!onUploadOrnament || uploadingOrnament} className="sr-only" onChange={e => { const file = e.target.files?.[0]; if (file) onUploadOrnament?.(file); e.target.value = ''; }} />
    </label>
    {value?.ornamentImageId && <button type="button" onClick={() => onChange(setOrnamentImage(value, null))} className="ml-2 rounded border border-white/20 px-3 py-2 text-sm">Убрать выбранное изображение</button>}
    <p className="text-xs text-white/60">Изображение публично доступно по ссылке: не загружайте личные данные. Файл сохраняется на сервере сразу и остаётся там даже после отмены или удаления выбора. Подходит растровое изображение; для прозрачности используйте PNG или WebP. Файл загружается сразу, а оформление применяется только после сохранения. Для ТВ подготовлен ограниченный кеш одного изображения до 2 МиБ; если изображения нет ни в сети, ни в кеше, показывается встроенный завиток.</p>
    <p className="text-xs text-white/60">Общие параметры действуют на все углы, если ниже не задано отдельное значение. Горизонтальные украшения и завитки гида не изменяются.</p>
    {ORNAMENT_CONTROLS.map(control => <SizeField key={control.id} control={control} value={value} onChange={onChange} />)}
    <CornerEditor value={value} onChange={onChange} />
    <p className="text-xs text-amber-200/80">Предпросмотр гида и приложений использует примеры; настройка остальных элементов разрабатывается. После сохранения проверьте читаемость и навигацию на пилотном ТВ.</p>
      </div>
    </div>
  </section>;
}
