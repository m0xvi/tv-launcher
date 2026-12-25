/** Bounded, data-only appearance schema. Rendering/editing will be introduced separately. */
export const APPEARANCE_ELEMENTS = ['logo', 'heading', 'text', 'wifi', 'clock', 'sidebar', 'buttons', 'ornaments', 'storyHeading', 'storyText', 'guideHeading', 'guideTab', 'guideCardTitle', 'guideCardText', 'guideDetailHeading', 'guideDetailText', 'guideAppsText', 'guideCard', 'guideAppTile', 'guidePanel'] as const;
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
export const ORNAMENT_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type OrnamentCorner = typeof ORNAMENT_CORNERS[number];
export interface OrnamentCornerSettings { visible?: boolean; width?: number; x?: number; y?: number }
export const BUILTIN_TV_FONTS = ['inter', 'jakarta', 'georgia', 'system'] as const;
export type BuiltinTvFont = typeof BUILTIN_TV_FONTS[number];
/** Only server-issued opaque font IDs are allowed, never CSS or URLs. */
export const TV_FONT_ID = /^font-[0-9a-f]{32}$/;
export interface TvAppearance {
  version: 1;
  elements: Partial<Record<AppearanceElement, AppearanceGeometry>>;
  ornamentStyle?: 'classic' | 'simple' | 'none' | 'custom';
  /** Public raster media ID owned by the same hotel, never a URL. */
  ornamentImageId?: string;
  ornamentCorners?: Partial<Record<OrnamentCorner, OrnamentCornerSettings>>;
  fonts?: { body?: BuiltinTvFont; display?: BuiltinTvFont };
  /** Selected font files; built-in fonts above remain the fallback. */
  customFonts?: { body?: string; display?: string };
}

/** Never accept free-form CSS, URLs or unbounded geometry from the admin API. */
export function validateTvAppearance(input: unknown): input is TvAppearance | null {
  if (input === null) return true; // reset to current built-in appearance
  const record = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!record(input) || Object.keys(input).some(k => !['version', 'elements', 'ornamentStyle', 'ornamentCorners', 'ornamentImageId', 'fonts', 'customFonts'].includes(k)) || input.version !== 1 || !record(input.elements)) return false;
  if (input.ornamentStyle !== undefined && !['classic', 'simple', 'none', 'custom'].includes(input.ornamentStyle as string)) return false;
  if (input.ornamentImageId !== undefined && (typeof input.ornamentImageId !== 'string' || !/^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(input.ornamentImageId))) return false;
  if (input.fonts !== undefined) {
    if (!record(input.fonts)) return false;
    for (const [key, value] of Object.entries(input.fonts)) {
      if (!['body', 'display'].includes(key) || typeof value !== 'string' || !BUILTIN_TV_FONTS.includes(value as BuiltinTvFont)) return false;
    }
  }
  if (input.customFonts !== undefined) {
    if (!record(input.customFonts)) return false;
    for (const [key, value] of Object.entries(input.customFonts)) {
      if (!['body', 'display'].includes(key) || typeof value !== 'string' || !TV_FONT_ID.test(value)) return false;
    }
  }
  if (input.ornamentCorners !== undefined) {
    if (!record(input.ornamentCorners)) return false;
    for (const [corner, settings] of Object.entries(input.ornamentCorners)) {
      if (!ORNAMENT_CORNERS.includes(corner as OrnamentCorner) || !record(settings)) return false;
      for (const [key, value] of Object.entries(settings)) {
        if (key === 'visible') { if (typeof value !== 'boolean') return false; }
        else if (key === 'width' || key === 'x' || key === 'y') {
          if (typeof value !== 'number' || !Number.isFinite(value) || value < (key === 'width' ? 2 : 0) || value > (key === 'width' ? 20 : 15)) return false;
        } else return false;
      }
    }
  }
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

/** Preserve all top-level settings when removing a single default value. */
export function compactTvAppearance(appearance: TvAppearance): TvAppearance | null {
  return !Object.keys(appearance.elements).length && Object.keys(appearance).every(key => key === 'version' || key === 'elements') ? null : appearance;
}
