import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, getMediaAssetById, getPropertyById, logAudit, updateDesignerProperty, UPLOADS_DIR } from './db.js';
import { findDesignerImage } from './designerResources.js';
import { getDesignerIdentity } from './designerIdentity.js';
import { validateTvAppearance } from './tvAppearance.js';
import { parseDraftVisual, validateDraftVisualResources, type DraftVisual } from './designerDraftVisual.js';
import type { Property } from './types.js';

/** Experimental internal service: caller must authenticate actorId; not mounted by the app. */
export type DesignerImageTarget = 'logo' | 'welcome' | 'checkout' | 'ornament';
export type DesignerImageBaseline = Partial<Record<DesignerImageTarget, Record<string, string>>>;
export class DesignerImageDenied extends Error {}
export class DesignerImageConflict extends Error {}
export class DesignerImageInvalid extends Error {}
export class DesignerImageLegacy extends Error {}
export function isImageTarget(value: string): value is DesignerImageTarget {
  return value === 'logo' || value === 'welcome' || value === 'checkout' || value === 'ornament';
}
function actorAllowed(actorId: string, propertyId: string): boolean {
  return getDesignerIdentity(actorId)?.propertyId === propertyId;
}
function targetPurpose(target: DesignerImageTarget) { return target === 'ornament' ? 'ornament' : target === 'logo' ? 'logo' : 'background'; }

/** Validate only safe, non-legacy descriptions captured by the server. */
export function parseDesignerImageBaseline(input: unknown): DesignerImageBaseline {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) throw new DesignerImageInvalid();
  const result: DesignerImageBaseline = {};
  for (const [key, raw] of Object.entries(input)) {
    if (!isImageTarget(key) || !raw || typeof raw !== 'object' || Array.isArray(raw) || Object.getPrototypeOf(raw) !== Object.prototype) throw new DesignerImageInvalid();
    const v = raw as Record<string, unknown>; const keys = Object.keys(v).sort().join(',');
    if (key !== 'ornament' && keys === 'kind' && v.kind === 'none') result[key] = { kind: 'none' };
    else if (key !== 'ornament' && keys === 'kind,path' && v.kind === 'builtin' && typeof v.path === 'string' && (key === 'logo' ? /^\/logos\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/ : /^\/backgrounds\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/).test(v.path)) result[key] = { kind: 'builtin', path: v.path };
    else if (key !== 'ornament' && keys === 'id,kind' && v.kind === 'asset' && typeof v.id === 'string' && /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(v.id)) result[key] = { kind: 'asset', id: v.id };
    else if (key === 'ornament' && keys === 'kind,style' && v.kind === 'style' && typeof v.style === 'string' && ['default', 'classic', 'simple', 'none'].includes(v.style)) result[key] = { kind: 'style', style: v.style };
    else if (key === 'ornament' && keys === 'id,kind,style' && v.kind === 'asset' && typeof v.id === 'string' && /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(v.id) && typeof v.style === 'string' && ['default', 'classic', 'simple', 'none', 'custom'].includes(v.style)) result[key] = { kind: 'asset', id: v.id, style: v.style };
    else throw new DesignerImageInvalid();
  }
  return result;
}

/** Return only known safe local references; never reveal arbitrary legacy URLs. */
function describe(property: Property, target: DesignerImageTarget): Record<string, string> {
  if (target === 'ornament') {
    const appearance = property.tvAppearance ?? null;
    if (!validateTvAppearance(appearance)) return { kind: 'legacy' };
    const style = appearance?.ornamentStyle ?? 'default';
    const id = appearance?.ornamentImageId;
    if (id) return findDesignerImage(property.id, id, 'ornament') ? { kind: 'asset', id, style } : { kind: 'legacy' };
    return style === 'custom' ? { kind: 'legacy' } : { kind: 'style', style };
  }
  const raw = target === 'logo' ? property.logoUrl : target === 'welcome' ? property.defaultWelcomeImage : property.defaultCheckoutImage;
  if (!raw) return { kind: 'none' };
  const match = /^\/api\/media\/(med-[a-z0-9]+-[a-z0-9]{1,8})$/.exec(raw);
  if (match) return findDesignerImage(property.id, match[1], targetPurpose(target)) ? { kind: 'asset', id: match[1] } : { kind: 'legacy' };
  const allowed = target === 'logo' ? /^\/logos\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/ : /^\/backgrounds\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/;
  return allowed.test(raw) ? { kind: 'builtin', path: raw } : { kind: 'legacy' };
}

export function readDesignerImageSelection(actorId: string, propertyId: string, target: DesignerImageTarget) {
  const db = getDb();
  if (db.isTransaction) throw new Error('Selection read must own its transaction');
  db.exec('BEGIN');
  try {
    const selection = readDesignerImageSelectionInTransaction(actorId, propertyId, target);
    db.exec('COMMIT'); return selection;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Caller must authenticate the request in the same transaction. */
export function readDesignerImageSelectionInTransaction(actorId: string, propertyId: string, target: DesignerImageTarget) {
  const db = getDb();
  if (!db.isTransaction) throw new Error('Selection read requires a transaction');
  if (!isImageTarget(target) || !actorAllowed(actorId, propertyId)) throw new DesignerImageDenied();
  const property = getPropertyById(propertyId);
  if (!property) throw new DesignerImageDenied();
  return describe(property, target);
}

/** Scope, expected old selection, image state, write and audit share one transaction. */
export function selectDesignerImage(actorId: string, propertyId: string, target: DesignerImageTarget, imageId: unknown, expected: unknown) {
  const db = getDb();
  if (db.isTransaction) throw new Error('Selection must own its transaction');
  db.exec('BEGIN IMMEDIATE');
  try {
    const selection = selectDesignerImageInTransaction(actorId, propertyId, target, imageId, expected);
    db.exec('COMMIT'); return selection;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Caller must authenticate the request in the same write transaction. */
export function selectDesignerImageInTransaction(actorId: string, propertyId: string, target: DesignerImageTarget, imageId: unknown, expected: unknown) {
  const db = getDb();
  if (!db.isTransaction) throw new Error('Selection requires a transaction');
  if (!isImageTarget(target) || !actorAllowed(actorId, propertyId)) throw new DesignerImageDenied();
  const property = getPropertyById(propertyId);
  if (!property) throw new DesignerImageDenied();
  const current = describe(property, target);
  if (current.kind === 'legacy') throw new DesignerImageLegacy();
  if (!isDeepStrictEqual(current, expected)) throw new DesignerImageConflict();
  if (typeof imageId !== 'string' || !findDesignerImage(propertyId, imageId, targetPurpose(target))) throw new DesignerImageInvalid();
  const asset = getMediaAssetById(imageId);
  if (!asset || !asset.filename || path.basename(asset.filename) !== asset.filename) throw new DesignerImageInvalid();
  try { if (!fs.lstatSync(path.join(UPLOADS_DIR, asset.filename)).isFile()) throw new DesignerImageInvalid(); }
  catch { throw new DesignerImageInvalid(); }
  const url = `/api/media/${imageId}`;
  const patch: Partial<Property> = target === 'logo' ? { logoUrl: url }
    : target === 'welcome' ? { defaultWelcomeImage: url }
    : target === 'checkout' ? { defaultCheckoutImage: url }
    : { tvAppearance: { ...(property.tvAppearance ?? { version: 1, elements: {} }), ornamentImageId: imageId, ornamentStyle: 'custom' } };
  const saved = updateDesignerProperty(propertyId, patch);
  if (!saved) throw new DesignerImageDenied();
  logAudit({ actor: actorId, action: 'DESIGNER_IMAGE_SELECTED', propertyId, details: JSON.stringify({ target, assetId: imageId }) });
  return describe(saved, target);
}

/** Caller authorizes administrator and owns the same transaction as approval. */
export function prepareReviewedDesignerImagesInTransaction(actorId: string, propertyId: string, proposed: DraftVisual['images'], baseline: DesignerImageBaseline): () => void {
  if (!getDb().isTransaction) throw new Error('Reviewed images require transaction');
  const images = parseDraftVisual({ scenes: {}, fonts: {}, images: proposed }).images;
  const expected = parseDesignerImageBaseline(baseline);
  const keys = Object.keys(images).sort();
  if (!keys.length || !isDeepStrictEqual(keys, Object.keys(expected).sort())) throw new DesignerImageInvalid();
  const property = getPropertyById(propertyId); if (!property) throw new DesignerImageDenied();
  for (const target of ['logo', 'welcome', 'checkout', 'ornament'] as const) if (Object.hasOwn(images, target)) {
    const current = describe(property, target);
    if (current.kind === 'legacy' || !isDeepStrictEqual(current, expected[target])) throw new DesignerImageConflict();
  }
  // Check against the pre-patch state. The returned synchronous closure must
  // run in this same transaction after the text and font updates.
  validateDraftVisualResources(propertyId, { scenes: {}, fonts: {}, images });
  return () => {
  if (!getDb().isTransaction) throw new Error('Reviewed images require transaction');
  const latest = getPropertyById(propertyId); if (!latest) throw new DesignerImageDenied();
  validateDraftVisualResources(propertyId, { scenes: {}, fonts: {}, images });
  const patch: Partial<Property> = {};
  for (const target of ['logo', 'welcome', 'checkout', 'ornament'] as const) if (Object.hasOwn(images, target)) {
    const id = images[target]; const url = id ? `/api/media/${id}` : '';
    if (target === 'logo') patch.logoUrl = url;
    else if (target === 'welcome') patch.defaultWelcomeImage = url;
    else if (target === 'checkout') patch.defaultCheckoutImage = url;
    else {
      const appearance = latest.tvAppearance ?? null;
      if (!validateTvAppearance(appearance)) throw new DesignerImageInvalid();
      const next = { ...(appearance ?? { version: 1 as const, elements: {} }) };
      if (id) { next.ornamentImageId = id; next.ornamentStyle = 'custom'; }
      else { delete next.ornamentImageId; if (next.ornamentStyle === 'custom') next.ornamentStyle = 'classic'; }
      patch.tvAppearance = next;
    }
  }
  if (!updateDesignerProperty(propertyId, patch)) throw new DesignerImageDenied();
  logAudit({ actor: actorId, action: 'DESIGNER_REVIEWED_IMAGES_APPLIED', propertyId, details: JSON.stringify({ targets: keys }) });
  };
}
