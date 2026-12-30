import { useEffect, useRef, useState } from 'react';
import type { PublishedScenes } from '../../../server/designerPublishedScenes';
import type { DraftVisual } from '../../../server/designerDraftVisual';
import type { DesignerScene } from '../../../server/designerScene';
import { DesignerSceneEditor } from './DesignerSceneEditor';

type Screen = keyof DraftVisual['scenes'];
type Option = { id: string; label: string };
type Props = {
  initial: DraftVisual;
  revision: number;
  images: Option[];
  fonts: Option[];
  publishedScenes?: PublishedScenes;
  disabled?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  loadFont?: (id: string, signal: AbortSignal) => Promise<ArrayBuffer | null>;
  onSave: (visual: DraftVisual, revision: number) => Promise<{ visual: DraftVisual; revision: number }>;
};
const screens: Array<{ id: Screen; label: string }> = [
  { id: 'home', label: 'Главный' }, { id: 'story', label: 'Об отеле' }, { id: 'guide', label: 'Гид' },
  { id: 'guide-detail', label: 'Подробности гида' }, { id: 'apps', label: 'Приложения' },
];
const blank = (): DesignerScene => ({ version: 1, elements: [] });
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Candidate visual section. Parent must remount on draft changes and authorize resources on server. */
export function DesignerDraftVisualPanel({ initial, revision, images, fonts, publishedScenes = {}, disabled = false, onDirtyChange, loadFont, onSave }: Props) {
  const [value, setValue] = useState(() => copy(initial)); const [baseline, setBaseline] = useState(() => copy(initial));
  const [currentRevision, setCurrentRevision] = useState(revision); const [screen, setScreen] = useState<Screen>('home');
  const [pending, setPending] = useState(false); const [message, setMessage] = useState(''); const busy = useRef(false);
  const changed = JSON.stringify(value) !== JSON.stringify(baseline);
  useEffect(() => { onDirtyChange?.(changed); }, [changed, onDirtyChange]);
  useEffect(() => { if (!changed) { setValue(copy(initial)); setBaseline(copy(initial)); setCurrentRevision(revision); } }, [initial, revision]);
  async function save() {
    if (busy.current || !changed || disabled) return;
    busy.current = true; setPending(true); setMessage('');
    try {
      const result = await onSave(copy(value), currentRevision);
      if (!Number.isSafeInteger(result.revision) || result.revision <= currentRevision) throw new Error('Invalid revision');
      setValue(copy(result.visual)); setBaseline(copy(result.visual)); setCurrentRevision(result.revision);
      setMessage('Черновик сохранён. На телевизорах ничего не изменилось.');
    } catch { setMessage('Не удалось сохранить черновик. Возможно, он изменён в другом окне; ваши правки остаются здесь.'); }
    finally { busy.current = false; setPending(false); }
  }
  return <section aria-label="Черновик оформления">
    <div className="designer-card designer-visual-toolbar">
      <div className="designer-card-heading"><span className="designer-eyebrow">ШАБЛОН</span><h2>Редактирование экранов</h2><p>Переключайтесь между экранами: изменения остаются в черновике. Сохранение не применяет их к ТВ.</p></div>
      <nav aria-label="Экраны шаблона" className="designer-tabs">{screens.map(item => <button key={item.id} type="button" aria-pressed={screen === item.id} disabled={pending} onClick={() => setScreen(item.id)}>{item.label}</button>)}</nav>
      <div className="designer-save-row"><span>{changed ? 'Есть несохранённые изменения' : 'Нет несохранённых изменений'}</span><button type="button" disabled={!changed || pending || disabled} onClick={() => void save()}>{pending ? 'Сохранение…' : 'Сохранить черновик'}</button></div>
      <div className="designer-save-row"><button type="button" disabled={pending || disabled || (!publishedScenes[screen] && !value.scenes[screen])} onClick={() => setValue(current => ({ ...current, scenes: { ...current.scenes, [screen]: null } }))}>Удалить сцену после согласования</button>{' '}<button type="button" disabled={pending || disabled || !Object.hasOwn(value.scenes, screen)} onClick={() => setValue(current => { const scenes = { ...current.scenes }; delete scenes[screen]; return { ...current, scenes }; })}>Не изменять этот экран</button></div>
      {value.scenes[screen] === null && <p>Сцена будет удалена после согласования.</p>}
      {message && <p role="status" className="designer-notice">{message}</p>}
    </div>
    {value.scenes[screen] !== null && <fieldset disabled={pending || disabled} className="designer-visual-fields"><DesignerSceneEditor value={value.scenes[screen] ?? publishedScenes[screen] ?? blank()} onChange={scene => setValue(current => ({ ...current, scenes: { ...current.scenes, [screen]: scene } }))} images={images} fonts={fonts} loadFont={loadFont} /></fieldset>}
  </section>;
}
