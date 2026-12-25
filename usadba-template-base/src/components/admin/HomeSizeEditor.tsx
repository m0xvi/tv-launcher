import { Fragment, useEffect, useState } from 'react';
import type { TvAppearance } from '../../../server/tvAppearance';
import type { Property } from '../../../server/types';
import { AppearancePreview } from './AppearancePreview';
import { HOME_SIZE_CONTROLS, ORNAMENT_CONTROLS, setHomeSize, setOrnamentStyle, type HomeSizeControl } from '../../lib/tvAppearanceControls';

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

export function HomeSizeEditor({ property, value, onChange }: { property: Property; value: TvAppearance | null; onChange: (next: TvAppearance | null) => void }) {
  return <section aria-label="Размеры экранов ТВ" className="space-y-4">
    <div>
      <h3 className="text-lg font-semibold">Размеры экранов ТВ</h3>
      <p className="mt-1 text-sm text-white/70">Изменения применяются ко всем ТВ отеля после сохранения. Существующий вид сохраняется, пока вы не изменили настройку. Поддерживаются перечисленные элементы главного экрана, гида и страницы об отеле.</p>
    </div>
    <AppearancePreview property={property} value={value} onChange={onChange} />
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
      if (style === 'default' || style === 'classic' || style === 'simple' || style === 'none') onChange(setOrnamentStyle(value, style === 'default' ? undefined : style));
    }}>
      <option value="default">Исходный</option><option value="classic">Классический</option><option value="simple">Сдержанный</option><option value="none">Без завитков</option>
    </select>
    <p className="text-xs text-white/60">Параметры действуют одинаково на четыре угла главного экрана. Горизонтальные украшения и завитки гида не изменяются.</p>
    {ORNAMENT_CONTROLS.map(control => <SizeField key={control.id} control={control} value={value} onChange={onChange} />)}
    <p className="text-xs text-amber-200/80">Предпросмотр гида и приложений использует примеры; настройка остальных элементов разрабатывается. После сохранения проверьте читаемость и навигацию на пилотном ТВ.</p>
  </section>;
}
