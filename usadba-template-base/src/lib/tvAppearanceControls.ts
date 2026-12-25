import { compactTvAppearance, ORNAMENT_CORNERS, BUILTIN_TV_FONTS, TV_FONT_ID, type BuiltinTvFont, type AppearanceElement, type AppearanceGeometry, type OrnamentCorner, type OrnamentCornerSettings, type TvAppearance } from '../../server/tvAppearance';

/** Explicit supported size controls: percent geometry and CSS-pixel typography. */
export const HOME_SIZE_CONTROLS = [
  { id: 'heading-size', label: 'Размер приветственного заголовка', element: 'heading', field: 'fontSize', min: 24, max: 100, step: 1, fallback: 72, unit: 'px' },
  { id: 'text-size', label: 'Размер приветственного текста', element: 'text', field: 'fontSize', min: 12, max: 48, step: 1, fallback: 24, unit: 'px' },
  { id: 'clock-size', label: 'Размер часов', element: 'clock', field: 'fontSize', min: 20, max: 80, step: 1, fallback: 48, unit: 'px' },
  { id: 'button-height', label: 'Высота кнопок боковой панели', element: 'buttons', field: 'height', min: 4, max: 9, step: 0.5, fallback: 6, unit: '% высоты экрана' },
  { id: 'button-width', label: 'Ширина кнопок боковой панели', element: 'buttons', field: 'width', min: 3, max: 10, step: 0.5, fallback: 5, unit: '% ширины экрана' },
  { id: 'wifi-width', label: 'Ширина карточки Wi-Fi', element: 'wifi', field: 'width', min: 60, max: 100, step: 1, fallback: 100, unit: '% блока' },
  { id: 'logo-width', label: 'Ширина логотипа на главном', element: 'logo', field: 'width', min: 3, max: 12, step: 0.5, fallback: 6, unit: '% ширины экрана' },
  { id: 'logo-height', label: 'Высота логотипа на главном', element: 'logo', field: 'height', min: 4, max: 15, step: 0.5, fallback: 8, unit: '% высоты экрана' },
  { id: 'story-heading-size', label: 'Заголовок страницы об отеле', element: 'storyHeading', field: 'fontSize', min: 20, max: 80, step: 1, fallback: 60, unit: 'px' },
  { id: 'story-text-size', label: 'Текст страницы об отеле', element: 'storyText', field: 'fontSize', min: 12, max: 48, step: 1, fallback: 24, unit: 'px' },
  { id: 'guide-heading-size', label: 'Заголовок гида', element: 'guideHeading', field: 'fontSize', min: 16, max: 48, step: 1, fallback: 24, unit: 'px' },
  { id: 'guide-tab-size', label: 'Названия разделов гида', element: 'guideTab', field: 'fontSize', min: 10, max: 20, step: 1, fallback: 14, unit: 'px' },
  { id: 'guide-card-title-size', label: 'Заголовки карточек гида', element: 'guideCardTitle', field: 'fontSize', min: 12, max: 40, step: 1, fallback: 20, unit: 'px' },
  { id: 'guide-card-text-size', label: 'Текст карточек гида', element: 'guideCardText', field: 'fontSize', min: 10, max: 28, step: 1, fallback: 14, unit: 'px' },
  { id: 'guide-detail-heading-size', label: 'Заголовки подробностей', element: 'guideDetailHeading', field: 'fontSize', min: 20, max: 64, step: 1, fallback: 36, unit: 'px' },
  { id: 'guide-detail-text-size', label: 'Текст подробностей', element: 'guideDetailText', field: 'fontSize', min: 12, max: 40, step: 1, fallback: 20, unit: 'px' },
  { id: 'guide-apps-text-size', label: 'Названия приложений', element: 'guideAppsText', field: 'fontSize', min: 10, max: 24, step: 1, fallback: 14, unit: 'px' },
  { id: 'guide-panel-width', label: 'Ширина окна гида', element: 'guidePanel', field: 'width', min: 70, max: 100, step: 1, fallback: 100, unit: '% доступной области' },
  { id: 'guide-panel-height', label: 'Высота окна гида', element: 'guidePanel', field: 'height', min: 70, max: 100, step: 1, fallback: 100, unit: '% доступной области' },
  { id: 'guide-card-width', label: 'Ширина карточек гида', element: 'guideCard', field: 'width', min: 60, max: 100, step: 1, fallback: 100, unit: '% ячейки' },
  { id: 'guide-card-height', label: 'Высота карточек гида', element: 'guideCard', field: 'height', min: 60, max: 100, step: 1, fallback: 100, unit: '% ячейки' },
  { id: 'guide-app-width', label: 'Ширина плиток приложений', element: 'guideAppTile', field: 'width', min: 60, max: 100, step: 1, fallback: 100, unit: '% ячейки' },
  { id: 'guide-app-height', label: 'Высота плиток приложений', element: 'guideAppTile', field: 'height', min: 60, max: 100, step: 1, fallback: 100, unit: '% ячейки' },
] as const;
export const ORNAMENT_CONTROLS = [
  { id: 'ornament-size', label: 'Размер угловых завитков', element: 'ornaments', field: 'width', min: 2, max: 20, step: 0.5, fallback: 8, unit: '% высоты экрана' },
  { id: 'ornament-inset-x', label: 'Отступ завитков по горизонтали', element: 'ornaments', field: 'x', min: 0, max: 15, step: 0.1, fallback: 1.2, unit: '% ширины экрана' },
  { id: 'ornament-inset-y', label: 'Отступ завитков по вертикали', element: 'ornaments', field: 'y', min: 0, max: 15, step: 0.1, fallback: 1.5, unit: '% высоты экрана' },
] as const;
export type HomeSizeControl = typeof HOME_SIZE_CONTROLS[number] | typeof ORNAMENT_CONTROLS[number];

export function setOrnamentStyle(appearance: TvAppearance | null, style: TvAppearance['ornamentStyle']): TvAppearance | null {
  const current: TvAppearance = appearance ?? { version: 1, elements: {} };
  const next = { ...current };
  if (style === undefined) delete next.ornamentStyle;
  else if (style === 'classic' || style === 'simple' || style === 'none' || style === 'custom') next.ornamentStyle = style;
  else throw new Error('Invalid ornament style');
  return compactTvAppearance(next);
}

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
  return compactTvAppearance({ ...current, elements });
}

/** Limit persisted values to the supported home-size controls before rendering. */
export function homeSize(appearance: TvAppearance | null | undefined, id: HomeSizeControl['id']): number | undefined {
  const control = [...HOME_SIZE_CONTROLS, ...ORNAMENT_CONTROLS].find(c => c.id === id)!;
  const value = appearance?.version === 1 ? appearance.elements?.[control.element]?.[control.field] : undefined;
  return typeof value === 'number' && Number.isFinite(value) && value >= control.min && value <= control.max ? value : undefined;
}

export function setOrnamentCorner(appearance: TvAppearance | null, corner: OrnamentCorner, field: keyof OrnamentCornerSettings, value: boolean | number | null): TvAppearance | null {
  if (!ORNAMENT_CORNERS.includes(corner)) throw new Error('Invalid corner');
  if (value !== null && (field === 'visible' ? typeof value !== 'boolean' : !['width', 'x', 'y'].includes(field) || typeof value !== 'number' || !Number.isFinite(value) || value < (field === 'width' ? 2 : 0) || value > (field === 'width' ? 20 : 15))) throw new Error('Invalid corner setting');
  if (!['visible', 'width', 'x', 'y'].includes(field)) throw new Error('Invalid corner field');
  const current: TvAppearance = appearance ?? { version: 1, elements: {} };
  const corners = { ...current.ornamentCorners };
  const settings = { ...corners[corner] };
  if (value === null || (field === 'visible' && value === true)) delete settings[field];
  else if (field === 'visible' && typeof value === 'boolean') settings.visible = value;
  else if (field !== 'visible' && typeof value === 'number') settings[field] = value;
  if (Object.keys(settings).length) corners[corner] = settings; else delete corners[corner];
  const next = { ...current };
  if (Object.keys(corners).length) next.ornamentCorners = corners; else delete next.ornamentCorners;
  return compactTvAppearance(next);
}

export function setOrnamentImage(appearance: TvAppearance | null, assetId: string | null): TvAppearance | null {
  if (assetId !== null && !/^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(assetId)) throw new Error('Invalid ornament image');
  const next: TvAppearance = { ...(appearance ?? { version: 1, elements: {} }) };
  if (assetId === null) { delete next.ornamentImageId; if (next.ornamentStyle === 'custom') delete next.ornamentStyle; }
  else { next.ornamentImageId = assetId; next.ornamentStyle = 'custom'; }
  return compactTvAppearance(next);
}

export function setBuiltinTvFont(appearance: TvAppearance | null, group: 'body' | 'display', font: BuiltinTvFont | null): TvAppearance | null {
  if (!['body', 'display'].includes(group) || (font !== null && !BUILTIN_TV_FONTS.includes(font))) throw new Error('Invalid font');
  const next: TvAppearance = { ...(appearance ?? { version: 1, elements: {} }) };
  const fonts = { ...next.fonts };
  if (font === null) delete fonts[group]; else fonts[group] = font;
  if (Object.keys(fonts).length) next.fonts = fonts; else delete next.fonts;
  return compactTvAppearance(next);
}

/** The built-in choice remains a fallback when a custom font is selected. */
export function setCustomTvFont(appearance: TvAppearance | null, group: 'body' | 'display', id: string | null): TvAppearance | null {
  if (!['body', 'display'].includes(group) || (id !== null && !TV_FONT_ID.test(id))) throw new Error('Invalid custom font');
  const next: TvAppearance = { ...(appearance ?? { version: 1, elements: {} }) };
  const fonts = { ...next.customFonts };
  if (id === null) delete fonts[group]; else fonts[group] = id;
  if (Object.keys(fonts).length) next.customFonts = fonts; else delete next.customFonts;
  return compactTvAppearance(next);
}

const FONT_FAMILIES: Record<BuiltinTvFont, string> = {
  inter: 'Inter, system-ui, sans-serif',
  jakarta: '"Plus Jakarta Sans", Inter, system-ui, sans-serif',
  georgia: 'Georgia, "Times New Roman", serif',
  system: 'system-ui, sans-serif',
};
export function tvBodyFont(appearance: TvAppearance | null | undefined): string {
  const font = appearance?.version === 1 ? appearance.fonts?.body : undefined;
  return font && Object.prototype.hasOwnProperty.call(FONT_FAMILIES, font) ? FONT_FAMILIES[font] : FONT_FAMILIES.inter;
}
export function tvDisplayFont(appearance: TvAppearance | null | undefined): BuiltinTvFont | undefined {
  const font = appearance?.version === 1 ? appearance.fonts?.display : undefined;
  return font && BUILTIN_TV_FONTS.includes(font) ? font : undefined;
}

/** Fallback used only while a custom decorative font is active. */
export function tvDisplayFontFallback(appearance: TvAppearance | null | undefined, theme: string | undefined): string {
  const builtin = tvDisplayFont(appearance);
  return builtin ? FONT_FAMILIES[builtin] : theme === 'modern' ? FONT_FAMILIES.inter : FONT_FAMILIES.georgia;
}
