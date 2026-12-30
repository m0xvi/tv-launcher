import fs from 'node:fs';
import path from 'node:path';
import { getDb, getMediaAssetById, UPLOADS_DIR } from './db.js';
import { parseDesignerScene, type DesignerScene } from './designerScene.js';
import { findDesignerFont, findDesignerImage } from './designerResources.js';

/** Candidate format for resource selections and per-screen scenes in a draft. */
export type DraftVisual = {
  scenes: Partial<Record<'home' | 'story' | 'guide' | 'guide-detail' | 'apps', DesignerScene | null>>;
  fonts: Partial<Record<'body' | 'display', string | null>>;
  images: Partial<Record<'logo' | 'welcome' | 'checkout' | 'ornament', string | null>>;
};
export class InvalidDraftVisual extends Error {}
const screens = ['home', 'story', 'guide', 'guide-detail', 'apps'] as const;
const imageTargets = ['logo', 'welcome', 'checkout', 'ornament'] as const;
function object(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new InvalidDraftVisual();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(value)) if (typeof key !== 'string' || !allowed.includes(key) || !descriptors[key]?.enumerable || !('value' in descriptors[key])) throw new InvalidDraftVisual();
  return value as Record<string, unknown>;
}
function fontId(value: unknown): string | null {
  if (value === null || (typeof value === 'string' && /^font-[0-9a-f]{32}$/.test(value))) return value;
  throw new InvalidDraftVisual();
}
function imageId(value: unknown): string | null {
  if (value === null || (typeof value === 'string' && /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(value))) return value;
  throw new InvalidDraftVisual();
}
export function parseDraftVisual(input: unknown): DraftVisual {
  try {
    const root = object(input, ['scenes', 'fonts', 'images']);
    if (!Object.hasOwn(root, 'scenes') || !Object.hasOwn(root, 'fonts') || !Object.hasOwn(root, 'images')) throw new InvalidDraftVisual();
    const scenes = object(root.scenes, screens), fonts = object(root.fonts, ['body', 'display']), images = object(root.images, imageTargets);
    const result: DraftVisual = { scenes: {}, fonts: {}, images: {} };
    for (const key of screens) if (Object.hasOwn(scenes, key)) result.scenes[key] = scenes[key] === null ? null : parseDesignerScene(scenes[key]);
    for (const key of ['body', 'display'] as const) if (Object.hasOwn(fonts, key)) result.fonts[key] = fontId(fonts[key]);
    for (const key of imageTargets) if (Object.hasOwn(images, key)) result.images[key] = imageId(images[key]);
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 256 * 1024) throw new InvalidDraftVisual();
    return result;
  } catch { throw new InvalidDraftVisual(); }
}
/** Requires actor/property authorization in the caller's transaction; references are not authorization. */
export function validateDraftVisualResources(propertyId: string, visual: DraftVisual): void {
  const checkFont = (id: string | null | undefined) => { if (id && !findDesignerFont(propertyId, id)) throw new InvalidDraftVisual(); };
  const checkImage = (id: string | null | undefined, kinds: Array<'logo' | 'background' | 'ornament'>, sceneImage = false) => {
    if (!id) return;
    if (!kinds.some(kind => findDesignerImage(propertyId, id, kind))) throw new InvalidDraftVisual();
    const asset = getMediaAssetById(id);
    if (!asset?.filename || path.basename(asset.filename) !== asset.filename) throw new InvalidDraftVisual();
    try {
      const stat = fs.lstatSync(path.join(UPLOADS_DIR, asset.filename));
      if (!stat.isFile() || stat.isSymbolicLink() || (sceneImage && stat.nlink !== 1)) throw new InvalidDraftVisual();
      // A scene file must not also belong to another asset, including a private
      // or soft-deleted one: their independent cleanup could unlink the same file.
      if (sceneImage && getDb().prepare('SELECT 1 FROM media_assets WHERE filename=? AND id<>? LIMIT 1').get(asset.filename, id)) throw new InvalidDraftVisual();
    } catch { throw new InvalidDraftVisual(); }
  };
  checkFont(visual.fonts.body); checkFont(visual.fonts.display);
  checkImage(visual.images.logo, ['logo']); checkImage(visual.images.welcome, ['background']); checkImage(visual.images.checkout, ['background']); checkImage(visual.images.ornament, ['ornament']);
  const sceneFonts = new Set<string>(); const sceneImages = new Set<string>();
  for (const scene of Object.values(visual.scenes)) for (const element of scene?.elements ?? []) {
    if (element.fontId && !sceneFonts.has(element.fontId)) { checkFont(element.fontId); sceneFonts.add(element.fontId); }
    if (element.imageId && !sceneImages.has(element.imageId)) { checkImage(element.imageId, ['logo', 'background', 'ornament'], true); sceneImages.add(element.imageId); }
  }
}
export function hasVisualChanges(visual: DraftVisual): boolean {
  return Boolean(Object.keys(visual.scenes).length || Object.keys(visual.fonts).length || Object.keys(visual.images).length);
}
