import type { AppearanceElement, AppearanceGeometry, TvAppearance } from '../../server/tvAppearance';

/** Values apply only to the home screen until other screens support the editor. */
export const HOME_SIZE_CONTROLS = [
  { id: 'heading-size', label: 'Размер приветственного заголовка', element: 'heading', field: 'fontSize', min: 24, max: 100, step: 1, fallback: 72, unit: 'px' },
  { id: 'text-size', label: 'Размер приветственного текста', element: 'text', field: 'fontSize', min: 12, max: 48, step: 1, fallback: 24, unit: 'px' },
  { id: 'clock-size', label: 'Размер часов', element: 'clock', field: 'fontSize', min: 20, max: 80, step: 1, fallback: 48, unit: 'px' },
  { id: 'button-height', label: 'Высота кнопок боковой панели', element: 'buttons', field: 'height', min: 4, max: 9, step: 0.5, fallback: 6, unit: '% высоты экрана' },
  { id: 'button-width', label: 'Ширина кнопок боковой панели', element: 'buttons', field: 'width', min: 3, max: 10, step: 0.5, fallback: 5, unit: '% ширины экрана' },
  { id: 'wifi-width', label: 'Ширина карточки Wi-Fi', element: 'wifi', field: 'width', min: 60, max: 100, step: 1, fallback: 100, unit: '% блока' },
] as const;
export type HomeSizeControl = typeof HOME_SIZE_CONTROLS[number];

export function setHomeSize(appearance: TvAppearance | null, control: HomeSizeControl, value: number | null): TvAppearance | null {
  const current: TvAppearance = appearance ?? { version: 1, elements: {} };
  const elements = { ...current.elements };
  const element: AppearanceElement = control.element;
  const geometry: AppearanceGeometry = { ...elements[element] };
  if (value === null) delete geometry[control.field];
  else {
    if (!Number.isFinite(value) || value < control.min || value > control.max) throw new Error('Invalid size');
    geometry[control.field] = value;
  }
  if (Object.keys(geometry).length) elements[element] = geometry;
  else delete elements[element];
  if (!Object.keys(elements).length && current.ornamentStyle === undefined) return null;
  return { ...current, elements };
}

/** Limit persisted values to the supported home-size controls before rendering. */
export function homeSize(appearance: TvAppearance | null | undefined, id: HomeSizeControl['id']): number | undefined {
  const control = HOME_SIZE_CONTROLS.find(c => c.id === id)!;
  const value = appearance?.version === 1 ? appearance.elements?.[control.element]?.[control.field] : undefined;
  return typeof value === 'number' && Number.isFinite(value) && value >= control.min && value <= control.max ? value : undefined;
}
