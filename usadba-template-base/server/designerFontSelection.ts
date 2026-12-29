import { isDeepStrictEqual } from 'node:util';
import { getDb, getPropertyById, logAudit, updateDesignerProperty } from './db.js';
import { getDesignerIdentity } from './designerIdentity.js';
import { findDesignerFont } from './designerResources.js';
import { validateTvAppearance } from './tvAppearance.js';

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
