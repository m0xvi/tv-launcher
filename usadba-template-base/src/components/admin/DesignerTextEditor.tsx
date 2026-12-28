import { useEffect, useRef, useState } from 'react';
import type { DesignerPreviewImages, DesignerPreviewView } from '../../lib/designerSamplePreview';
import { DesignerSamplePreview } from './DesignerSamplePreview';

type TextDraft = Pick<DesignerPreviewView, 'name' | 'subtitle' | 'defaultWelcomeNote'>;
type TextPatch = Partial<TextDraft>;
/** The parent must authenticate and scope the request; these are not security checks. */
export type DesignerTextSave = (propertyId: string, patch: TextPatch, expected: TextPatch) => Promise<{ view: DesignerPreviewView; liveUpdate: 'requested' | 'failed' }>;

function texts(view: DesignerPreviewView): TextDraft {
  return { name: view.name, subtitle: view.subtitle, defaultWelcomeNote: view.defaultWelcomeNote };
}

/** Unconnected UI building block. Never give it a full Property or real room payload. */
export function DesignerTextEditor({ view, onSave, images }: { view: DesignerPreviewView; onSave: DesignerTextSave; images?: DesignerPreviewImages }) {
  // Remount on scope changes: drafts and in-flight responses cannot cross hotels.
  return <DesignerTextEditorForProperty key={view.id} view={view} onSave={onSave} images={images} />;
}

function DesignerTextEditorForProperty({ view, onSave, images }: { view: DesignerPreviewView; onSave: DesignerTextSave; images?: DesignerPreviewImages }) {
  const [baseline, setBaseline] = useState(() => texts(view));
  const [draft, setDraft] = useState(() => texts(view));
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const alive = useRef(false);
  const busy = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const fields: Array<keyof TextDraft> = ['name', 'subtitle', 'defaultWelcomeNote'];
  const changed = fields.filter(key => draft[key] !== baseline[key]);
  const valid = draft.name.trim().length > 0 && draft.name.length <= 120 && draft.subtitle.length <= 200 && draft.defaultWelcomeNote.length <= 4000;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || !changed.length || !valid) return;
    busy.current = true; setPending(true); setNotice('');
    const patch: TextPatch = {}; const expected: TextPatch = {};
    for (const key of changed) { patch[key] = draft[key]; expected[key] = baseline[key]; }
    try {
      const saved = await onSave(view.id, patch, expected);
      if (!alive.current) return;
      if (saved.view.id !== view.id) throw new Error('Unexpected property');
      const savedTexts = texts(saved.view);
      setBaseline(savedTexts); setDraft(savedTexts);
      setNotice(saved.liveUpdate === 'failed'
        ? 'Изменения сохранены, но отправка обновления ТВ не удалась. Получение на ТВ не подтверждено.'
        : 'Изменения сохранены; обновление запрошено. Получение на ТВ не подтверждено.');
    } catch {
      if (alive.current) setNotice('Не удалось подтвердить сохранение. Возможно, данные изменились или связь прервалась после записи. Ваши правки сохранены в форме; скопируйте их перед обновлением данных и проверьте перед повтором.');
    } finally {
      busy.current = false;
      if (alive.current) setPending(false);
    }
  }

  return <section aria-label="Редактор текстов отеля">
    <form onSubmit={save}>
      <fieldset disabled={pending}>
        <label>Название отеля<input aria-label="Название отеля" value={draft.name} maxLength={120} required onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>Подзаголовок<input aria-label="Подзаголовок" value={draft.subtitle} maxLength={200} onChange={event => setDraft({ ...draft, subtitle: event.target.value })} /></label>
        <label>Приветствие<textarea aria-label="Приветствие" value={draft.defaultWelcomeNote} maxLength={4000} onChange={event => setDraft({ ...draft, defaultWelcomeNote: event.target.value })} /></label>
        <button type="submit" disabled={!changed.length || !valid}>{pending ? 'Сохранение…' : 'Сохранить тексты'}</button>
      </fieldset>
    </form>
    {notice && <p role="status">{notice}</p>}
    <div aria-label="Образец экрана"><DesignerSamplePreview view={{ ...view, ...draft }} draft={view.tvAppearance ?? null} screen="home" images={images} /></div>
  </section>;
}
