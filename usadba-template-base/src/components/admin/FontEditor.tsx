import { useEffect, useState } from 'react';
import { TV_FONT_ID, type TvAppearance } from '../../../server/tvAppearance';
import type { Property } from '../../../server/types';
import { deleteAdminFont, listAdminFonts, uploadAdminFont, type AdminFontInfo } from '../../lib/api';
import { setCustomTvFont } from '../../lib/tvAppearanceControls';

export function FontEditor({ property, value, onChange, busy, onBusyChange }: {
  property: Property; value: TvAppearance | null; onChange: (value: TvAppearance | null) => void;
  busy: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const [fonts, setFonts] = useState<AdminFontInfo[]>([]);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null); setFonts([]); setConfigured(false);
    void listAdminFonts(property.id, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setFonts(result.fonts.filter(font => TV_FONT_ID.test(font.id) && font.propertyId === property.id));
      setConfigured(result.uploadConfigured === true);
    }).catch(() => { if (!controller.signal.aborted) setError('Список шрифтов недоступен.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [property.id]);
  async function upload(file: File) {
    if (busy || !configured) return;
    onBusyChange?.(true); setError(null);
    try {
      const font = await uploadAdminFont(property.id, file);
      if (!TV_FONT_ID.test(font.id) || font.propertyId !== property.id) throw new Error('Сервер вернул неверный идентификатор шрифта.');
      setFonts(current => [...current, font]);
    } catch (err) { setError(err instanceof Error ? err.message : 'Не удалось загрузить шрифт.'); }
    finally { onBusyChange?.(false); }
  }
  async function remove(id: string) {
    if (busy) return;
    onBusyChange?.(true); setError(null);
    try { await deleteAdminFont(property.id, id); setFonts(current => current.filter(font => font.id !== id)); setConfirmId(null); }
    catch (err) { setError(err instanceof Error ? err.message : 'Не удалось удалить шрифт.'); }
    finally { onBusyChange?.(false); }
  }
  const label = (font: AdminFontInfo) => `${font.id.slice(0, 13)}… · ${Math.ceil(font.size / 1024)} КиБ`;
  return <section aria-label="Собственные шрифты" className="space-y-3 rounded-xl border border-white/15 bg-black/20 p-3">
    <h4 className="font-semibold text-amber-200">Собственные шрифты</h4>
    <p className="text-xs text-white/70">Файл сразу сохраняется на сервере после проверки. Выбор действует на все ТВ только после сохранения настроек. Отмена не удаляет файл. Убедитесь, что у отеля есть право использовать шрифт.</p>
    {loading ? <p className="text-xs">Загрузка списка…</p> : <>
      {!configured && <p className="text-xs text-amber-200">Загрузка шрифтов на сервере не настроена. Уже загруженные файлы доступны для выбора.</p>}
      <label className="inline-flex rounded border border-white/20 px-3 py-2 text-sm">{busy ? 'Обработка…' : 'Загрузить шрифт (до 4 МиБ)'}
        <input type="file" accept=".ttf,.otf,.woff,.woff2" disabled={!configured || busy || !onBusyChange} className="sr-only" onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ''; }} />
      </label>
      {(['body', 'display'] as const).map(group => {
        const current = value?.customFonts?.[group] ?? '';
        return <label key={group} className="block text-sm">{group === 'body' ? 'Собственный шрифт основного текста' : 'Собственный шрифт заголовков'}
          <select aria-label={group === 'body' ? 'Собственный шрифт основного текста' : 'Собственный шрифт заголовков'} value={current} disabled={busy} className="ml-2 rounded bg-neutral-950 px-2 py-1" onChange={e => { const id = e.target.value; if (!id || fonts.some(font => font.id === id)) onChange(setCustomTvFont(value, group, id || null)); }}>
            <option value="">Использовать встроенный</option>
            {current && !fonts.some(font => font.id === current) && <option value={current}>Выбранный файл недоступен</option>}
            {fonts.map(font => <option key={font.id} value={font.id}>{label(font)}</option>)}
          </select>
        </label>;
      })}
      <p className="text-xs text-white/60">Встроенный выбор выше используется как запасной. Неиспользуемые файлы можно удалить; файлы, выбранные в сохранённых или несохранённых настройках, защищены от удаления здесь.</p>
      {fonts.map(font => {
        const used = [value?.customFonts?.body, value?.customFonts?.display, property.tvAppearance?.customFonts?.body, property.tvAppearance?.customFonts?.display].includes(font.id);
        return <div key={font.id} className="flex flex-wrap items-center gap-2 text-xs"><span>{label(font)}</span>
          {confirmId === font.id ? <><span>Удалить файл с сервера?</span><button type="button" disabled={busy || used} onClick={() => void remove(font.id)} className="rounded border border-red-300/60 px-2 py-1">Подтвердить удаление</button><button type="button" onClick={() => setConfirmId(null)} className="rounded border border-white/20 px-2 py-1">Отмена</button></> : <button type="button" disabled={busy || used || !onBusyChange} title={used ? 'Сначала снимите выбор и сохраните настройки' : undefined} onClick={() => setConfirmId(font.id)} className="rounded border border-white/20 px-2 py-1 disabled:opacity-40">Удалить</button>}
          {used && <span className="text-white/60">Выбран</span>}
        </div>;
      })}
    </>}
    {error && <p role="alert" className="text-xs text-rose-200">{error}</p>}
  </section>;
}
