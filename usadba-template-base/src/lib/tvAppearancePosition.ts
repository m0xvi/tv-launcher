import type { CSSProperties } from 'react';
import { compactTvAppearance, type TvAppearance } from '../../server/tvAppearance';

/** Elements supported by the visual editor, grouped by preview screen. */
export const MOVABLE_HOME_ELEMENTS = [
  { id: 'logo', label: 'Логотип' },
  { id: 'heading', label: 'Заголовок' },
  { id: 'text', label: 'Приветственный текст' },
  { id: 'clock', label: 'Часы и погода' },
  { id: 'wifi', label: 'Карточка Wi-Fi' },
  { id: 'sidebar', label: 'Боковая панель' },
] as const;
export const MOVABLE_STORY_ELEMENTS = [
  { id: 'storyHeading', label: 'Заголовок страницы об отеле' },
  { id: 'storyText', label: 'Текст страницы об отеле' },
] as const;
export const MOVABLE_GUIDE_SHARED = [
  { id: 'guidePanel', label: 'Окно гида' },
  { id: 'guideHeading', label: 'Заголовок гида' },
  { id: 'guideTab', label: 'Название вкладки гида' },
] as const;
export const MOVABLE_GUIDE_CARDS = [
  { id: 'guideCard', label: 'Карточки гида' },
  { id: 'guideCardTitle', label: 'Заголовки карточек' },
  { id: 'guideCardText', label: 'Текст карточек' },
] as const;
export const MOVABLE_GUIDE_DETAIL = [
  { id: 'guideDetailHeading', label: 'Заголовок подробностей' },
  { id: 'guideDetailText', label: 'Текст подробностей' },
] as const;
export const MOVABLE_GUIDE_APPS = [{ id: 'guideAppTile', label: 'Плитки приложений' }, { id: 'guideAppsText', label: 'Названия приложений' }] as const;
export const MOVABLE_ELEMENTS = [...MOVABLE_HOME_ELEMENTS, ...MOVABLE_STORY_ELEMENTS, ...MOVABLE_GUIDE_SHARED, ...MOVABLE_GUIDE_CARDS, ...MOVABLE_GUIDE_DETAIL, ...MOVABLE_GUIDE_APPS] as const;
export type MovableHomeElement = typeof MOVABLE_ELEMENTS[number]['id'];
export const OFFSET_LIMIT = 40;
export type Offset = { x: number; y: number };

const validOffset = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= OFFSET_LIMIT ? value : 0;
export function getHomeOffset(appearance: TvAppearance | null | undefined, id: MovableHomeElement): Offset {
  const item = appearance?.version === 1 ? appearance.elements?.[id] : undefined;
  return { x: validOffset(item?.offsetX), y: validOffset(item?.offsetY) };
}
export function setHomeOffset(appearance: TvAppearance | null, id: MovableHomeElement, offset: Offset): TvAppearance | null {
  if ((id === 'guideCard' || id === 'guideAppTile' || id === 'guidePanel') || !MOVABLE_ELEMENTS.some(item => item.id === id) || !Number.isFinite(offset.x) || !Number.isFinite(offset.y) || Math.abs(offset.x) > OFFSET_LIMIT || Math.abs(offset.y) > OFFSET_LIMIT) throw new Error('Invalid position');
  const current: TvAppearance = appearance ?? { version: 1, elements: {} };
  const elements = { ...current.elements };
  const geometry = { ...elements[id] };
  if (offset.x === 0) delete geometry.offsetX; else geometry.offsetX = offset.x;
  if (offset.y === 0) delete geometry.offsetY; else geometry.offsetY = offset.y;
  if (Object.keys(geometry).length) elements[id] = geometry; else delete elements[id];
  return compactTvAppearance({ ...current, elements });
}
export function homeOffsetStyle(appearance: TvAppearance | null | undefined, id: MovableHomeElement): CSSProperties {
  const { x, y } = getHomeOffset(appearance, id);
  if (!x && !y) return {};
  // The sidebar is already absolutely positioned; changing position/transform would break its centering.
  return id === 'sidebar' ? { marginLeft: `${x}vw`, marginTop: `${y}vh` } : { position: 'relative', left: `${x}vw`, top: `${y}vh` };
}
/** Clamp a pointer move both to the preview bounds and to the permitted stored range. */
export function dragHomeOffset(start: Offset, rect: { left: number; top: number; right: number; bottom: number }, dx: number, dy: number, width: number, height: number): Offset {
  if (!(width > 0 && height > 0) || ![dx, dy, rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite)) return start;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const round = (v: number) => Math.round(v * 10) / 10;
  const x = start.x + clamp(dx, Math.min(0, -rect.left), Math.max(0, width - rect.right)) * 100 / width;
  const y = start.y + clamp(dy, Math.min(0, -rect.top), Math.max(0, height - rect.bottom)) * 100 / height;
  return { x: round(clamp(x, -OFFSET_LIMIT, OFFSET_LIMIT)), y: round(clamp(y, -OFFSET_LIMIT, OFFSET_LIMIT)) };
}
