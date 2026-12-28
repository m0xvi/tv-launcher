import { useEffect, useRef, useState } from 'react';
import { loadDesignerImages, selectDesignerImage, uploadDesignerImage, type DesignerImage, type ImageSelection, type ImageTarget } from '../../lib/designerImagesApi';

/** Inactive UI candidate. Files are PUBLIC; category checks cannot identify guest photographs. */
export function DesignerImageEditor({ token }: { token: string }) {
  const [target, setTarget] = useState<ImageTarget>('logo');
  const session = useRef({ token, version: 0 });
  if (session.current.token !== token) session.current = { token, version: session.current.version + 1 };
  return <section aria-label="Изображения отеля">
    <h2>Изображения отеля</h2>
    <p>Загруженные файлы доступны публично. Не загружайте фотографии гостей или другие личные данные. Загрузка сама по себе не меняет экраны ТВ.</p>
    <label>Назначение <select aria-label="Назначение изображения" value={target} onChange={e => {
      if (e.target.value === 'logo' || e.target.value === 'welcome' || e.target.value === 'checkout' || e.target.value === 'ornament') setTarget(e.target.value);
    }}><option value="logo">Логотип</option><option value="welcome">Фон приветствия</option><option value="checkout">Фон выезда</option><option value="ornament">Завиток</option></select></label>
    <Images key={`${target}-${session.current.version}`} token={token} target={target} />
  </section>;
}
function Images({ token, target }: { token: string; target: ImageTarget }) {
  const [data, setData] = useState<{ images: DesignerImage[]; selection: ImageSelection } | null>(null);
  const [selected, setSelected] = useState(''); const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false); const busy = useRef(false); const alive = useRef(false);
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true; const controller = new AbortController();
    void loadDesignerImages(token, target, controller.signal).then(result => {
      if (!alive.current || controller.signal.aborted) return; setData(result); setSelected(result.selection.kind === 'asset' ? result.selection.id : '');
    }).catch(() => { if (alive.current && !controller.signal.aborted) setNotice('Не удалось загрузить изображения.'); });
    return () => { alive.current = false; controller.abort(); activeRequest.current?.abort(); };
  }, [token, target]);
  async function upload(file: File) {
    if (!data || data.selection.kind === 'legacy' || busy.current) return;
    busy.current = true; setPending(true); setNotice(''); const controller = new AbortController(); activeRequest.current = controller;
    try {
      const result = await uploadDesignerImage(token, target, file, controller.signal);
      if (!alive.current || controller.signal.aborted) return;
      setData(current => current ? { ...current, images: [result, ...current.images.filter(item => item.id !== result.id)] } : current);
      setSelected(result.id); setNotice('Файл загружен публично. Чтобы изменить экран, нажмите «Применить изображение».');
    } catch { if (alive.current && !controller.signal.aborted) setNotice('Не удалось подтвердить загрузку. Проверьте список перед повтором.'); }
    finally { if (activeRequest.current === controller) { busy.current = false; activeRequest.current = null; if (alive.current) setPending(false); } }
  }
  async function apply(event: React.FormEvent) {
    event.preventDefault(); if (!data || data.selection.kind === 'legacy' || !selected || busy.current) return;
    busy.current = true; setPending(true); setNotice(''); const controller = new AbortController(); activeRequest.current = controller;
    try {
      const result = await selectDesignerImage(token, target, selected, data.selection, controller.signal);
      if (!alive.current || controller.signal.aborted) return;
      setData(current => current ? { ...current, selection: result.selection } : current);
      setNotice(result.liveUpdate === 'failed' ? 'Изображение сохранено, но отправка обновления ТВ не удалась.' : 'Изображение сохранено; обновление запрошено. Получение на ТВ не подтверждено.');
    } catch { if (alive.current && !controller.signal.aborted) setNotice('Не удалось подтвердить сохранение. Возможно, данные изменились или связь прервалась после записи; проверьте текущий выбор перед повтором.'); }
    finally { if (activeRequest.current === controller) { busy.current = false; activeRequest.current = null; if (alive.current) setPending(false); } }
  }
  if (!data) return <p role={notice ? 'alert' : 'status'}>{notice || 'Загрузка изображений…'}</p>;
  const blocked = data.selection.kind === 'legacy';
  return <form onSubmit={apply}>
    {blocked && <p role="alert">Текущая ссылка требует проверки администратора. Она не будет заменена автоматически.</p>}
    <fieldset disabled={pending || blocked}>
      <label>Загрузить публичное изображение <input aria-label="Загрузить публичное изображение" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={e => {
        const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = '';
      }} /></label>
      <label>Выбрать изображение <select aria-label="Выбрать изображение" value={selected} onChange={e => setSelected(e.target.value)}>
        <option value="">Не выбрано</option>{data.images.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
      </select></label>
      {data.images.find(item => item.id === selected) && <img alt="Выбранное изображение отеля" src={data.images.find(item => item.id === selected)!.url} style={{ maxWidth: '240px', maxHeight: '160px' }} />}
      <button type="submit" disabled={!selected}>{pending ? 'Обработка…' : 'Применить изображение'}</button>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
  </form>;
}
