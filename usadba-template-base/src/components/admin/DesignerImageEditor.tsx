import { useEffect, useRef, useState } from 'react';
import { loadDesignerImages, selectDesignerImage, uploadDesignerImage, type DesignerImage, type ImageSelection, type ImageTarget } from '../../lib/designerImagesApi';

/** Inactive UI candidate. Files are PUBLIC; category checks cannot identify guest photographs. */
export function DesignerImageEditor({ token, onPreview, onUnauthorized, libraryOnly = false }: { token: string; onPreview?: (target: ImageTarget, id: string | null) => void; onUnauthorized?: () => void; libraryOnly?: boolean }) {
  const session = useRef({ token, version: 0 });
  if (session.current.token !== token) session.current = { token, version: session.current.version + 1 };
  return <ImageEditorSession key={session.current.version} token={token} onPreview={onPreview} onUnauthorized={onUnauthorized} libraryOnly={libraryOnly} />;
}
function ImageEditorSession({ token, onPreview, onUnauthorized, libraryOnly }: { token: string; onPreview?: (target: ImageTarget, id: string | null) => void; onUnauthorized?: () => void; libraryOnly: boolean }) {
  const [target, setTarget] = useState<ImageTarget>('logo');
  const [choices, setChoices] = useState<Partial<Record<ImageTarget, string>>>({});
  const choose = (kind: ImageTarget, id: string) => { setChoices(current => ({ ...current, [kind]: id })); onPreview?.(kind, id || null); };
  return <section aria-label="Изображения отеля" className="designer-card designer-images">
    <span className="designer-eyebrow">МЕДИАТЕКА</span><h2>Изображения отеля</h2>
    <p>Загруженные файлы доступны публично. Не загружайте фотографии гостей или другие личные данные. {libraryOnly ? 'Выберите загруженное изображение в сохранённом шаблоне и отправьте на рассмотрение.' : 'Загрузка и выбор меняют только образец; реальные ТВ изменятся после применения. Фон выезда в образце пока не отображается.'}</p>
    <label className="designer-screen-select">Назначение <select aria-label="Назначение изображения" value={target} onChange={e => {
      if (e.target.value === 'logo' || e.target.value === 'welcome' || e.target.value === 'checkout' || e.target.value === 'ornament') setTarget(e.target.value);
    }}><option value="logo">Логотип</option><option value="welcome">Фон приветствия</option><option value="checkout">Фон выезда</option><option value="ornament">Завиток</option></select></label>
    <Images key={target} token={token} target={target} remembered={choices[target]} onChoose={id => choose(target, id)} onUnauthorized={onUnauthorized} libraryOnly={libraryOnly} />
  </section>;
}
function Images({ token, target, remembered, onChoose, onUnauthorized, libraryOnly }: { token: string; target: ImageTarget; remembered?: string; onChoose: (id: string) => void; onUnauthorized?: () => void; libraryOnly: boolean }) {
  const [data, setData] = useState<{ images: DesignerImage[]; selection: ImageSelection } | null>(null);
  const [selected, setSelected] = useState(''); const [notice, setNotice] = useState('');
  const rememberedAtOpen = useRef(remembered); const chooseRef = useRef(onChoose); chooseRef.current = onChoose;
  const unauthorizedRef = useRef(onUnauthorized); unauthorizedRef.current = onUnauthorized;
  const unauthorized = () => unauthorizedRef.current?.();
  const [pending, setPending] = useState(false); const busy = useRef(false); const alive = useRef(false);
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true; const controller = new AbortController();
    void loadDesignerImages(token, target, controller.signal, unauthorized).then(result => {
      if (!alive.current || controller.signal.aborted) return;
      setData(result);
      const active = result.selection.kind === 'asset' && (target !== 'ornament' || result.selection.style === 'custom') ? result.selection.id : '';
      const candidate = rememberedAtOpen.current ?? active;
      const verified = result.selection.kind !== 'legacy' && result.images.some((item: DesignerImage) => item.id === candidate) ? candidate : '';
      setSelected(verified); chooseRef.current(verified);
    }).catch(() => { if (alive.current && !controller.signal.aborted) setNotice('Не удалось загрузить изображения.'); });
    return () => { alive.current = false; controller.abort(); activeRequest.current?.abort(); };
  }, [token, target]);
  async function upload(file: File) {
    if (!data || data.selection.kind === 'legacy' || busy.current) return;
    busy.current = true; setPending(true); setNotice(''); const controller = new AbortController(); activeRequest.current = controller;
    try {
      const result = await uploadDesignerImage(token, target, file, controller.signal, unauthorized);
      if (!alive.current || controller.signal.aborted) return;
      setData(current => current ? { ...current, images: [result, ...current.images.filter(item => item.id !== result.id)] } : current);
      setSelected(result.id); chooseRef.current(result.id); setNotice(libraryOnly ? 'Файл загружен публично. Выберите его в шаблоне и отправьте на рассмотрение.' : 'Файл загружен публично. Чтобы изменить экран, нажмите «Применить изображение».');
    } catch { if (alive.current && !controller.signal.aborted) setNotice('Не удалось подтвердить загрузку. Проверьте список перед повтором.'); }
    finally { if (activeRequest.current === controller) { busy.current = false; activeRequest.current = null; if (alive.current) setPending(false); } }
  }
  async function apply(event: React.FormEvent) {
    event.preventDefault(); if (libraryOnly || !data || data.selection.kind === 'legacy' || !selected || busy.current) return;
    busy.current = true; setPending(true); setNotice(''); const controller = new AbortController(); activeRequest.current = controller;
    try {
      const result = await selectDesignerImage(token, target, selected, data.selection, controller.signal, unauthorized);
      if (!alive.current || controller.signal.aborted) return;
      setData(current => current ? { ...current, selection: result.selection } : current);
      setNotice(result.liveUpdate === 'failed' ? 'Изображение сохранено, но отправка обновления ТВ не удалась.' : 'Изображение сохранено; обновление запрошено. Получение на ТВ не подтверждено.');
    } catch { if (alive.current && !controller.signal.aborted) setNotice('Не удалось подтвердить сохранение. Возможно, данные изменились или связь прервалась после записи; проверьте текущий выбор перед повтором.'); }
    finally { if (activeRequest.current === controller) { busy.current = false; activeRequest.current = null; if (alive.current) setPending(false); } }
  }
  if (!data) return <p role={notice ? 'alert' : 'status'}>{notice || 'Загрузка изображений…'}</p>;
  const blocked = data.selection.kind === 'legacy';
  return <form className="designer-controls" onSubmit={apply}>
    {blocked && <p role="alert">Текущая ссылка требует проверки администратора. Она не будет заменена автоматически.</p>}
    <fieldset disabled={pending || blocked}>
      <label>Загрузить публичное изображение <input aria-label="Загрузить публичное изображение" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={e => {
        const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = '';
      }} /></label>
      <label>Выбрать изображение <select aria-label="Выбрать изображение" value={selected} onChange={e => {
        const id = e.target.value;
        if (id === '' || data.images.some(item => item.id === id)) { setSelected(id); chooseRef.current(id); }
      }}>
        <option value="">Не выбрано</option>{data.images.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
      </select></label>
      {data.images.find(item => item.id === selected) && <img alt="Выбранное изображение отеля" src={data.images.find(item => item.id === selected)!.url} style={{ maxWidth: '240px', maxHeight: '160px' }} />}
      {!libraryOnly && <button className="designer-primary" type="submit" disabled={!selected}>{pending ? 'Обработка…' : 'Применить изображение'}</button>}
    </fieldset>
    {notice && <p className="designer-notice" role="status">{notice}</p>}
  </form>;
}
