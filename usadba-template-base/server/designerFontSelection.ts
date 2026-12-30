import { isDeepStrictEqual } from 'node:util';
import { getDb, getPropertyById, logAudit, updateDesignerProperty } from './db.js';
import { getDesignerIdentity } from './designerIdentity.js';
import { findDesignerFont } from './designerResources.js';
import { validateTvAppearance } from './tvAppearance.js';
import { parseDraftVisual, type DraftVisual } from './designerDraftVisual.js';

// Transactional foundation only: not exposed as an HTTP endpoint.
export class DesignerFontDenied extends Error {}
export class DesignerFontInvalid extends Error {}
export class DesignerFontConflict extends Error {}
export type DesignerFontSlot = 'body' | 'display';

function checkedCurrent(actorId: string, propertyId: string) {
  if (getDesignerIdentity(actorId)?.propertyId !== propertyId) throw new DesignerFontDenied();
  const property = getPropertyById(propertyId);
  if (!property) throw new DesignerFontDenied();
  const appearance = property.tvAppearance ?? null;
  if (!validateTvAppearance(appearance)) throw new DesignerFontInvalid();
  const fonts = appearance?.customFonts ?? {};
  // An inaccessible legacy reference must not be exposed or silently overwritten.
  if (Object.values(fonts).some(id => !findDesignerFont(propertyId, id))) throw new DesignerFontInvalid();
  return { appearance, fonts };
}

/** Caller verifies the session inside the same transaction. */
export function readDesignerFontsInTransaction(actorId: string, propertyId: string) {
  if (!getDb().isTransaction) throw new Error('Font read requires transaction');
  const { fonts } = checkedCurrent(actorId, propertyId);
  return { body: fonts.body ?? null, display: fonts.display ?? null };
}

/** Compare one slot, preserve all other appearance fields, and audit atomically. */
export function selectDesignerFontInTransaction(actorId: string, propertyId: string, slot: unknown, id: unknown, expected: unknown) {
  if (!getDb().isTransaction) throw new Error('Font selection requires transaction');
  if (slot !== 'body' && slot !== 'display') throw new DesignerFontInvalid();
  const { appearance, fonts } = checkedCurrent(actorId, propertyId);
  if (id !== null && (typeof id !== 'string' || !findDesignerFont(propertyId, id))) throw new DesignerFontInvalid();
  if (expected !== null && (typeof expected !== 'string' || !/^font-[0-9a-f]{32}$/.test(expected))) throw new DesignerFontInvalid();
  if (!isDeepStrictEqual(fonts[slot] ?? null, expected)) throw new DesignerFontConflict();
  const next = { ...(appearance ?? { version: 1 as const, elements: {} }), customFonts: { ...fonts } };
  if (id === null) delete next.customFonts[slot]; else next.customFonts[slot] = id as string;
  if (!Object.keys(next.customFonts).length) delete (next as { customFonts?: typeof next.customFonts }).customFonts;
  if (!validateTvAppearance(next)) throw new DesignerFontInvalid();
  if (!updateDesignerProperty(propertyId, { tvAppearance: next })) throw new DesignerFontDenied();
  logAudit({ actor: actorId, action: 'DESIGNER_FONT_SELECTED', propertyId, details: JSON.stringify({ slot }) });
  return { body: next.customFonts?.body ?? null, display: next.customFonts?.display ?? null };
}

/** Caller authorizes an administrator and holds the same write transaction as
 * the text update and draft approval. Compare only the slots in the proposal. */
export function applyReviewedDesignerFontsInTransaction(actorId: string, propertyId: string, proposed: DraftVisual['fonts'], baseline: DraftVisual['fonts']) {
  if (!getDb().isTransaction) throw new Error('Reviewed fonts require transaction');
  const fonts = parseDraftVisual({ scenes: {}, fonts: proposed, images: {} }).fonts;
  const expected = parseDraftVisual({ scenes: {}, fonts: baseline, images: {} }).fonts;
  const keys = Object.keys(fonts).sort();
  if (!keys.length || !isDeepStrictEqual(keys, Object.keys(expected).sort())) throw new DesignerFontInvalid();
  const property = getPropertyById(propertyId); if (!property) throw new DesignerFontDenied();
  const appearance = property.tvAppearance ?? null;
  if (!validateTvAppearance(appearance)) throw new DesignerFontInvalid();
  const current = appearance?.customFonts ?? {};
  if (Object.values(current).some(id => !findDesignerFont(propertyId, id))) throw new DesignerFontInvalid();
  const next = { ...(appearance ?? { version: 1 as const, elements: {} }), customFonts: { ...current } };
  for (const slot of ['body', 'display'] as const) if (Object.hasOwn(fonts, slot)) {
    if ((current[slot] ?? null) !== expected[slot]) throw new DesignerFontConflict();
    const id = fonts[slot];
    if (id === null) delete next.customFonts[slot];
    else if (typeof id === 'string' && findDesignerFont(propertyId, id)) next.customFonts[slot] = id;
    else throw new DesignerFontInvalid();
  }
  if (!Object.keys(next.customFonts).length) delete (next as { customFonts?: typeof next.customFonts }).customFonts;
  if (!validateTvAppearance(next) || !updateDesignerProperty(propertyId, { tvAppearance: next })) throw new DesignerFontInvalid();
  logAudit({ actor: actorId, action: 'DESIGNER_REVIEWED_FONTS_APPLIED', propertyId, details: JSON.stringify({ slots: keys }) });
}
