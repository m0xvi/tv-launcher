/** Bounded, data-only appearance schema. Rendering/editing will be introduced separately. */
export const APPEARANCE_ELEMENTS = ['logo', 'heading', 'text', 'wifi', 'clock', 'sidebar', 'buttons', 'ornaments', 'storyHeading', 'storyText', 'guideHeading', 'guideTab', 'guideCardTitle', 'guideCardText', 'guideDetailHeading', 'guideDetailText', 'guideAppsText'] as const;
export type AppearanceElement = typeof APPEARANCE_ELEMENTS[number];
export interface AppearanceGeometry {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fontSize?: number;
  /** Offset from default layout as percent of screen dimensions. */
  offsetX?: number;
  offsetY?: number;
}
export interface TvAppearance {
  version: 1;
  elements: Partial<Record<AppearanceElement, AppearanceGeometry>>;
  ornamentStyle?: 'classic' | 'simple' | 'none';
}

/** Never accept free-form CSS, URLs or unbounded geometry from the admin API. */
export function validateTvAppearance(input: unknown): input is TvAppearance | null {
  if (input === null) return true; // reset to current built-in appearance
  const record = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!record(input) || Object.keys(input).some(k => !['version', 'elements', 'ornamentStyle'].includes(k)) || input.version !== 1 || !record(input.elements)) return false;
  if (input.ornamentStyle !== undefined && !['classic', 'simple', 'none'].includes(input.ornamentStyle as string)) return false;
  for (const [name, value] of Object.entries(input.elements)) {
    if (!APPEARANCE_ELEMENTS.includes(name as AppearanceElement) || !record(value)) return false;
    for (const [key, number] of Object.entries(value)) {
      if (!['x', 'y', 'width', 'height', 'fontSize', 'offsetX', 'offsetY'].includes(key) || typeof number !== 'number' || !Number.isFinite(number)) return false;
      const [min, max] = key === 'offsetX' || key === 'offsetY' ? [-40, 40] : key === 'fontSize' ? [8, 144] : key === 'width' || key === 'height' ? [1, 100] : [0, 100];
      if (number < min || number > max) return false;
    }
    if (typeof value.x === 'number' && typeof value.width === 'number' && value.x + value.width > 100) return false;
    if (typeof value.y === 'number' && typeof value.height === 'number' && value.y + value.height > 100) return false;
  }
  return true;
}
