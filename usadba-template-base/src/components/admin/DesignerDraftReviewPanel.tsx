import { useEffect, useRef, useState } from 'react';
import type { DraftTemplate } from '../../../server/designerDraftTemplates';

type ReviewDraft = Pick<DraftTemplate, 'id' | 'name' | 'status' | 'revision' | 'updatedAt' | 'content' | 'baseline' | 'visual' | 'fontBaseline' | 'imageBaseline' | 'sceneBaseline'>;
type Result = { draft: ReviewDraft; liveUpdate: 'requested' | 'failed' | 'not_requested' };
type Props = {
  propertyId: string;
  list: (propertyId: string, signal: AbortSignal) => Promise<ReviewDraft[]>;
  review: (propertyId: string, id: string, revision: number, action: 'approve' | 'reject', signal: AbortSignal) => Promise<Result>;
};
const labels: Record<string, string> = {
  name: 'Название объекта', subtitle: 'Подзаголовок', locationLabel: 'Местоположение', logoText: 'Текст логотипа', accentColor: 'Основной цвет', fontTheme: 'Тема шрифтов', tvAppearance: 'Оформление экрана', defaultWelcomeNote: 'Приветствие', farewellMessage: 'Прощание', checkoutChecklist: 'Памятка при выезде', amenities: 'Удобства', houseRules: 'Правила', guestGuide: 'Гид', customGuide: 'Разделы гида', showWeather: 'Показывать погоду', showAmenities: 'Показывать удобства', showHouseRules: 'Показывать правила',
};
const describe = (value: unknown) => typeof value === 'string' ? value || '—' : value === undefined ? '—' : JSON.stringify(value, null, 2);
const missingBaselines = (draft: ReviewDraft) => JSON.stringify(Object.keys(draft.visual.scenes).sort()) !== JSON.stringify(Object.keys(draft.sceneBaseline ?? {}).sort()) || JSON.stringify(Object.keys(draft.visual.fonts).sort()) !== JSON.stringify(Object.keys(draft.fontBaseline ?? {}).sort()) || JSON.stringify(Object.keys(draft.visual.images).sort()) !== JSON.stringify(Object.keys(draft.imageBaseline ?? {}).sort());
const screenLabels = { home: 'Главный экран', story: 'Об отеле', guide: 'Гид', 'guide-detail': 'Подробности гида', apps: 'Приложения' } as const;

/** Candidate review UI. Mount only with the corresponding scoped review API. */
export function DesignerDraftReviewPanel({ propertyId, list, review }: Props) {
  const [drafts, setDrafts] = useState<ReviewDraft[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(''); const [refresh, setRefresh] = useState(0);
  const request = useRef<AbortController | null>(null); const inFlight = useRef(false);
  useEffect(() => {
    const controller = new AbortController(); request.current = controller;
    inFlight.current = false; setBusy(false); setLoading(true); setDrafts([]); setSelected(null); setMessage('');
    void list(propertyId, controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setDrafts(items.filter(item => item.status !== 'draft')); setLoading(false);
    }, () => { if (!controller.signal.aborted) { setMessage('Не удалось загрузить предложения. Попробуйте обновить список.'); setLoading(false); } });
    return () => { controller.abort(); if (request.current === controller) request.current = null; };
  }, [propertyId, list, refresh]);
  const draft = drafts.find(item => item.id === selected);
  async function decide(action: 'approve' | 'reject') {
    if (!draft || draft.status !== 'submitted' || inFlight.current || (action === 'approve' && missingBaselines(draft))) return;
    if (!window.confirm(action === 'approve' ? 'Одобрить предложение и применить изменения к объекту?' : 'Отклонить это предложение?')) return;
    const controller = request.current; if (!controller || controller.signal.aborted) return;
    inFlight.current = true; setBusy(true); setMessage('');
    try {
      const result = await review(propertyId, draft.id, draft.revision, action, controller.signal);
      if (controller.signal.aborted) return;
      if (result.draft.id !== draft.id || result.draft.status !== (action === 'approve' ? 'approved' : 'rejected') || result.draft.revision <= draft.revision) throw new Error('Invalid response');
      setDrafts(current => current.map(item => item.id === draft.id ? result.draft : item));
      setMessage(action === 'reject' ? 'Предложение отклонено. Настройки объекта не изменены.' : result.liveUpdate !== 'requested' ? 'Предложение одобрено и сохранено, но уведомление телевизоров не подтверждено. Проверьте обновление на ТВ.' : 'Предложение одобрено и сохранено. Запрошено обновление телевизоров.');
    } catch {
      if (!controller.signal.aborted) setMessage('Не удалось подтвердить результат. Предложение могло измениться или уже быть обработано; обновите список перед повтором.');
    } finally { if (request.current === controller) { inFlight.current = false; if (!controller.signal.aborted) setBusy(false); } }
  }
  return <section aria-label="Предложения дизайнера">
    <h2>Предложения дизайнера</h2>
    <p>Сначала проверьте изменения. Данные в колонке «Было» зафиксированы при подготовке предложения и могут отличаться от текущих настроек.</p>
    <button type="button" disabled={loading || busy} onClick={() => setRefresh(n => n + 1)}>Обновить список</button>
    {loading && <p role="status">Загрузка предложений…</p>}
    {message && <p role="status">{message}</p>}
    {!loading && !drafts.length && <p>Предложений пока нет.</p>}
    <ul>{drafts.map(item => <li key={item.id}><button type="button" disabled={busy} aria-pressed={selected === item.id} onClick={() => { setSelected(item.id); setMessage(''); }}>{item.name} · {item.status === 'submitted' ? 'На рассмотрении' : item.status === 'approved' ? 'Одобрено' : 'Отклонено'}</button></li>)}</ul>
    {draft && <article>
      <h3>{draft.name}</h3><p>Версия {draft.revision} · {draft.updatedAt}</p>
      <table><thead><tr><th>Настройка</th><th>Было при подготовке</th><th>Предлагается</th></tr></thead><tbody>
        {Object.entries(draft.content).map(([key, value]) => <tr key={key}><th scope="row">{labels[key] ?? key}</th><td><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{describe((draft.baseline as Record<string, unknown>)[key])}</pre></td><td><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{describe(value)}</pre></td></tr>)}
        {(Object.keys(draft.visual.scenes) as Array<keyof typeof screenLabels>).map(screen => <tr key={`scene-${screen}`}><th scope="row">Сцена: {screenLabels[screen]}</th><td><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{describe(draft.sceneBaseline?.[screen] ?? null)}</pre></td><td><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{draft.visual.scenes[screen] === null ? 'Удалить сцену' : describe(draft.visual.scenes[screen])}</pre></td></tr>)}
        {(['body', 'display'] as const).filter(slot => Object.hasOwn(draft.visual.fonts, slot)).map(slot => <tr key={`font-${slot}`}><th scope="row">{slot === 'body' ? 'Основной шрифт' : 'Шрифт заголовков'}</th><td>{Object.hasOwn(draft.fontBaseline ?? {}, slot) ? draft.fontBaseline?.[slot] ?? 'Встроенный' : 'Неизвестно'}</td><td>{draft.visual.fonts[slot] ?? 'Встроенный'}</td></tr>)}
        {(['logo', 'welcome', 'checkout', 'ornament'] as const).filter(target => Object.hasOwn(draft.visual.images, target)).map(target => { const id = draft.visual.images[target]; return <tr key={`image-${target}`}><th scope="row">{({ logo: 'Логотип', welcome: 'Фон приветствия', checkout: 'Фон выезда', ornament: 'Узор' })[target]}</th><td><pre style={{ whiteSpace: 'pre-wrap' }}>{describe(draft.imageBaseline?.[target])}</pre></td><td>{id && /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(id) ? <><span>{id}</span><img alt="Предлагаемое изображение" src={`/api/media/${id}`} style={{ maxWidth: 180, maxHeight: 100 }} /></> : 'Удалить изображение'}</td></tr>; })}
      </tbody></table>
      {missingBaselines(draft) && <p role="note">Нет исходного снимка для некоторых изменений. Отклоните предложение и попросите дизайнера создать новый черновик.</p>}
      {draft.status === 'submitted' && <div><button type="button" disabled={busy || missingBaselines(draft)} onClick={() => void decide('approve')}>Одобрить и применить</button>{' '}<button type="button" disabled={busy} onClick={() => void decide('reject')}>Отклонить</button></div>}
    </article>}
  </section>;
}
