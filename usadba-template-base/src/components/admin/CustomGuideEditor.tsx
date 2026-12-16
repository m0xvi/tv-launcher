import type { CustomGuideNode } from '../../../server/types';
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';

interface Props {
  nodes: CustomGuideNode[];
  onChange: (nodes: CustomGuideNode[]) => void;
}

function newNode(depth: number): CustomGuideNode {
  return {
    id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    title: depth === 1 ? 'Новый раздел' : depth === 2 ? 'Новый подраздел' : 'Новая карточка',
    description: '',
    children: [],
  };
}

function NodeList({ nodes, onChange, depth }: Props & { depth: number }) {
  function update(index: number, node: CustomGuideNode) {
    onChange(nodes.map((current, i) => i === index ? node : current));
  }
  function move(index: number, delta: number) {
    const next = [...nodes];
    const other = index + delta;
    if (other < 0 || other >= next.length) return;
    [next[index], next[other]] = [next[other], next[index]];
    onChange(next);
  }
  return <div className="space-y-3">
    {nodes.map((node, index) => <div key={node.id} className="space-y-2 rounded-xl border border-white/15 bg-black/25 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-amber-200">{depth === 1 ? 'Раздел' : depth === 2 ? 'Подраздел' : 'Карточка'}</span>
        <input aria-label={`Название: ${node.title}`} value={node.title} maxLength={120}
          onChange={event => update(index, { ...node, title: event.target.value })}
          className="min-w-[160px] flex-1 rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm" />
        <button type="button" aria-label={`Поднять: ${node.title}`} disabled={index === 0} onClick={() => move(index, -1)} className="rounded-lg border border-white/15 p-2 disabled:opacity-30"><ChevronUp className="h-4 w-4" /></button>
        <button type="button" aria-label={`Опустить: ${node.title}`} disabled={index === nodes.length - 1} onClick={() => move(index, 1)} className="rounded-lg border border-white/15 p-2 disabled:opacity-30"><ChevronDown className="h-4 w-4" /></button>
        <button type="button" aria-label={`Удалить: ${node.title}`} onClick={() => {
          if (window.confirm(`Удалить «${node.title}»${node.children.length ? ' вместе со всеми подразделами' : ''}? Изменения вступят в силу после сохранения.`)) onChange(nodes.filter((_, i) => i !== index));
        }} className="rounded-lg border border-rose-400/30 p-2 text-rose-300"><Trash2 className="h-4 w-4" /></button>
      </div>
      <textarea aria-label={`Описание: ${node.title}`} value={node.description} maxLength={4000} rows={2}
        placeholder="Описание или текст для гостя (необязательно)"
        onChange={event => update(index, { ...node, description: event.target.value })}
        className="w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm" />
      {depth < 3 && <div className="space-y-2 border-l border-amber-300/30 pl-3">
        <NodeList nodes={node.children} depth={depth + 1} onChange={children => update(index, { ...node, children })} />
        <button type="button" disabled={node.children.length >= 30} onClick={() => update(index, { ...node, children: [...node.children, newNode(depth + 1)] })}
          className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-amber-100 disabled:opacity-40"><Plus className="h-3 w-3" />{depth === 1 ? 'Добавить подраздел' : 'Добавить карточку'}</button>
      </div>}
    </div>)}
  </div>;
}

export function CustomGuideEditor({ nodes, onChange }: Props) {
  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-4">
      <div><h3 className="text-sm font-semibold">Собственные разделы</h3>
        <p className="mt-1 text-xs text-white/65">Раздел → подраздел → карточка. Текст и порядок можно менять; удаление сохраняется только после нажатия «Сохранить».</p></div>
      <button type="button" disabled={nodes.length >= 30} onClick={() => onChange([...nodes, newNode(1)])}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/10 px-3 py-2 text-xs disabled:opacity-40"><Plus className="h-4 w-4" /> Добавить раздел</button>
    </div>
    {nodes.length === 0 && <p className="rounded-lg border border-white/10 p-3 text-xs text-white/60">Пока нет собственных разделов. Существующие карточки гида сохраняются отдельно.</p>}
    <NodeList nodes={nodes} onChange={onChange} depth={1} />
  </div>;
}
