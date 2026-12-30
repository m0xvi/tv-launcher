import { useCallback, useEffect, useRef, useState } from 'react';
import { readFontResponse } from '../../lib/fontBytes';
import { designerSampleMessage, type DesignerPreviewView } from '../../lib/designerSamplePreview';
import { tvBodyFont, tvDisplayFontFallback } from '../../lib/tvAppearanceControls';

type Font = { id: string; mime: string; size: number; name?: string | null };
type Selection = { body: string | null; display: string | null };
const validId = (v: unknown): v is string => typeof v === 'string' && /^font-[0-9a-f]{32}$/.test(v);

export function DesignerFontEditor({ token, view, onUnauthorized, libraryOnly = false }: { token: string; view: DesignerPreviewView; onUnauthorized?: () => void; libraryOnly?: boolean }) {
  const [fonts, setFonts] = useState<Font[]>([]); const [saved, setSaved] = useState<Selection>({ body: null, display: null });
  const [draft, setDraft] = useState<Selection>({ body: null, display: null });
  const [enabled, setEnabled] = useState(false); const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<string | null>(null); const [nameDraft, setNameDraft] = useState('');
  const [zoom, setZoom] = useState(100);
  const [frameVersion, setFrameVersion] = useState(0); const [scale, setScale] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null); const container = useRef<HTMLDivElement>(null);
  const faces = useRef(new Map<string, FontFace>()); const current = useRef({ draft, view }); current.current = { draft, view };
  const unauthorizedRef = useRef(onUnauthorized); unauthorizedRef.current = onUnauthorized;
  const request = useCallback(async (url: string, init: RequestInit = {}) => {
    const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers }, credentials: 'omit', cache: 'no-store', redirect: 'error' });
    if (response.status === 401) unauthorizedRef.current?.();
    if (!response.ok) throw new Error(response.status === 409 ? 'Настройки изменились. Обновите страницу и повторите.' : 'Не удалось выполнить запрос.');
    return response;
  }, [token]);
  useEffect(() => {
    const controller = new AbortController();
    void request('/api/designer/fonts', { signal: controller.signal }).then(r => r.json()).then(data => {
      if (!Array.isArray(data.fonts) || data.fonts.length > 3 || !data.selection || !['body', 'display'].every(k => data.selection[k] === null || validId(data.selection[k]))) throw new Error();
      const list = data.fonts as Font[];
      if (!list.every(f => validId(f.id) && ['font/ttf', 'font/otf'].includes(f.mime) && typeof f.size === 'number' && f.size >= 0 && f.size <= 8 * 1024 * 1024 && (f.name === null || (typeof f.name === 'string' && f.name.length <= 80)))) throw new Error();
      setFonts(list); setSaved(data.selection); setDraft(data.selection); setEnabled(data.uploadConfigured === true);
    }).catch(() => { if (!controller.signal.aborted) setMessage('Не удалось загрузить шрифты.'); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [request]);
  useEffect(() => {
    const el = container.current; if (!el) return;
    const resize = () => setScale(el.clientWidth / 1280); resize();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }
    const observer = new ResizeObserver(resize); observer.observe(el); return () => observer.disconnect();
  }, []);
  const apply = useCallback(() => {
    const node = frame.current?.contentDocument?.querySelector<HTMLElement>('.usadba-tv'); if (!node) return;
    const { draft: d, view: v } = current.current;
    const body = d.body && faces.current.has(d.body) ? `HotelFont-${d.body}` : undefined;
    const display = d.display && faces.current.has(d.display) ? `HotelFont-${d.display}` : undefined;
    node.style.fontFamily = body ? `"${body}", ${tvBodyFont(v.tvAppearance)}` : tvBodyFont(v.tvAppearance);
    if (display) { node.dataset.customDisplay = 'true'; node.style.setProperty('--tv-custom-display-font', `"${display}", ${tvDisplayFontFallback(v.tvAppearance, v.fontTheme)}`); }
    else { delete node.dataset.customDisplay; node.style.removeProperty('--tv-custom-display-font'); }
  }, []);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'hotel-tv-design-preview-ready') frame.current?.contentWindow?.postMessage(designerSampleMessage(current.current.view, current.current.view.tvAppearance, 'home'), window.location.origin);
      if (event.data?.type === 'hotel-tv-design-preview-updated') window.requestAnimationFrame(apply);
    };
    window.addEventListener('message', receive); return () => window.removeEventListener('message', receive);
  }, [apply]);
  useEffect(() => { frame.current?.contentWindow?.postMessage(designerSampleMessage(view, view.tvAppearance, 'home'), window.location.origin); }, [view, frameVersion]);
  useEffect(() => {
    const doc = frame.current?.contentDocument; const win = frame.current?.contentWindow; if (!doc || !win) return;
    const ids = [...new Set([draft.body, draft.display].filter(validId))];
    const controller = new AbortController(); let active = true; const installed: FontFace[] = [];
    faces.current.clear(); apply();
    void Promise.all(ids.map(async id => {
      try {
        const response = await request(`/api/designer/fonts/${id}`, { signal: controller.signal });
        const bytes = await readFontResponse(response, controller.signal); if (!bytes) throw new Error();
        const face = new (win as Window & typeof globalThis).FontFace(`HotelFont-${id}`, bytes);
        await face.load(); if (!active || controller.signal.aborted || frame.current?.contentDocument !== doc) return;
        doc.fonts.add(face); installed.push(face); faces.current.set(id, face); apply();
      } catch { if (active && !controller.signal.aborted) setMessage('Шрифт не удалось показать в образце.'); }
    }));
    return () => { active = false; controller.abort(); for (const face of installed) doc.fonts.delete(face); faces.current.clear(); };
  }, [draft.body, draft.display, frameVersion, request, apply]);
  async function upload(file: File) {
    if (busy || !enabled) return;
    if (file.size > 4 * 1024 * 1024) { setMessage('Файл больше 4 МиБ.'); return; }
    setBusy(true); setMessage('');
    try {
      const font = await (await request('/api/designer/fonts', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file })).json() as Font;
      if (!validId(font.id)) throw new Error();
      let name: string | null = file.name.replace(/\.(ttf|otf|woff2?)$/i, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 80).normalize('NFC') || null;
      if (name) {
        try { const result = await (await request(`/api/designer/fonts/${font.id}/name`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, expected: null }) })).json(); name = result.name; }
        catch { name = null; }
      }
      setFonts(list => [...list, { ...font, name }]); setMessage(libraryOnly ? 'Шрифт загружен в библиотеку. Выберите его в сохранённом шаблоне и отправьте на рассмотрение.' : 'Шрифт загружен. Выберите его и нажмите «Применить».');
    } catch { setMessage('Не удалось загрузить шрифт. Проверьте файл или попробуйте позже.'); } finally { setBusy(false); }
  }
  async function save(slot: keyof Selection) {
    if (libraryOnly) return;
    setBusy(true); setMessage('');
    try {
      const result = await (await request('/api/designer/fonts/selection', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slot, id: draft[slot], expected: saved[slot] }) })).json();
      if (!result.selection || !['body', 'display'].every(k => result.selection[k] === null || validId(result.selection[k]))) throw new Error();
      setSaved(result.selection); setMessage(result.liveUpdate === 'failed' ? 'Шрифт сохранён, но отправка обновления на ТВ не удалась.' : 'Шрифт сохранён, обновление ТВ запрошено; получение не подтверждено.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Не удалось сохранить шрифт.'); } finally { setBusy(false); }
  }
  async function rename(font: Font) {
    const name = nameDraft.trim().normalize('NFC');
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) { setMessage('Введите название длиной до 80 символов.'); return; }
    setBusy(true); setMessage('');
    try {
      const result = await (await request(`/api/designer/fonts/${font.id}/name`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, expected: font.name ?? null }) })).json();
      if (typeof result.name !== 'string') throw new Error();
      setFonts(list => list.map(item => item.id === font.id ? { ...item, name: result.name } : item)); setEditing(null); setMessage('Название шрифта сохранено.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Не удалось переименовать шрифт.'); } finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (libraryOnly || !window.confirm('Удалить неиспользуемый шрифт?')) return;
    setBusy(true); setMessage('');
    try { await request(`/api/designer/fonts/${id}`, { method: 'DELETE' }); setFonts(list => list.filter(f => f.id !== id)); setMessage('Шрифт удалён.'); }
    catch { setMessage('Не удалось удалить шрифт. Возможно, он используется.'); } finally { setBusy(false); }
  }
  return <div className="designer-text-layout">
    <section className="designer-card designer-controls designer-font-controls"><div className="designer-card-heading"><span className="designer-eyebrow">ТИПОГРАФИКА</span><h2>Шрифты отеля</h2></div>
      <p>Загрузите TTF, OTF, WOFF или WOFF2 до 4 МиБ. Используйте только шрифты, на которые у вас есть права. Не более трёх файлов на объект.</p>
      {libraryOnly && <p className="designer-notice">Шрифты сохраняются в библиотеке. Для применения выберите шрифт в шаблоне; выбор ниже меняет только образец. Удаление отключено.</p>}
      {loading ? <p>Загрузка…</p> : <>
        {!enabled && <p className="designer-notice">Загрузка на сервере пока не настроена. Ранее загруженные шрифты доступны для выбора.</p>}
        <label>Выберите файл<input type="file" accept=".ttf,.otf,.woff,.woff2" disabled={!enabled || busy || fonts.length >= 3} onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} /></label>
        {(['body', 'display'] as const).map(slot => <div key={slot} className="designer-control-group"><label>{slot === 'body' ? 'Основной текст' : 'Заголовки'}<select value={draft[slot] ?? ''} disabled={busy} onChange={e => setDraft(d => ({ ...d, [slot]: e.target.value || null }))}><option value="">Встроенный шрифт</option>{fonts.map((font, i) => <option key={font.id} value={font.id}>{font.name || `Шрифт ${i + 1}`} · {Math.ceil(font.size / 1024)} КиБ</option>)}</select></label>{!libraryOnly && <button type="button" disabled={busy || draft[slot] === saved[slot]} onClick={() => void save(slot)}>Применить</button>}</div>)}
        {fonts.map((font, i) => <div key={font.id} className="designer-font-item">
          {editing === font.id ? <><label>Название шрифта<input aria-label={`Название шрифта ${i + 1}`} value={nameDraft} maxLength={80} onChange={e => setNameDraft(e.target.value)} /></label><div className="designer-guide-actions"><button type="button" disabled={busy} onClick={() => void rename(font)}>Сохранить название</button><button type="button" disabled={busy} onClick={() => setEditing(null)}>Отмена</button></div></> : <><span>{font.name || `Шрифт ${i + 1}`} · {Math.ceil(font.size / 1024)} КиБ</span><div className="designer-guide-actions"><button type="button" disabled={busy} onClick={() => { setEditing(font.id); setNameDraft(font.name || `Шрифт ${i + 1}`); }}>Переименовать</button>{!libraryOnly && <button type="button" disabled={busy || Object.values(saved).includes(font.id) || Object.values(draft).includes(font.id)} onClick={() => void remove(font.id)}>Удалить</button>}</div></>}
        </div>)}
      </>}
      {message && <p className="designer-notice" role="status">{message}</p>}
    </section>
    <section className="designer-card designer-preview-card"><div className="designer-card-heading"><span className="designer-eyebrow">ПРЕДПРОСМОТР</span><h2>Главный экран</h2><p>{libraryOnly ? 'Образец использует действующие тексты объекта; выбор шрифта не сохраняется.' : 'Выбор виден в образце до применения.'}</p></div>
      <div className="designer-zoom" aria-label="Масштаб образца шрифтов"><button type="button" aria-label="Уменьшить образец шрифтов" disabled={zoom <= 100} onClick={() => setZoom(v => Math.max(100, v - 25))}>−</button><span>{zoom}%</span><button type="button" aria-label="Увеличить образец шрифтов" disabled={zoom >= 200} onClick={() => setZoom(v => Math.min(200, v + 25))}>+</button><button type="button" disabled={zoom === 100} onClick={() => setZoom(100)}>По размеру</button></div>
      <div ref={container} className="designer-zoom-scroll" style={{ height: `${scale * 720}px` }}><div style={{ width: `${scale * 1280 * zoom / 100}px`, height: `${scale * 720 * zoom / 100}px`, position: 'relative' }}><iframe ref={frame} title="Образец шрифтов ТВ" src="/admin/design-preview" onLoad={() => setFrameVersion(v => v + 1)} style={{ position: 'absolute', top: 0, left: 0, width: 1280, height: 720, border: 0, transform: `scale(${scale * zoom / 100})`, transformOrigin: 'top left' }} /></div></div>
    </section>
  </div>;
}
