import { isDeepStrictEqual } from 'node:util';
import { getDb, getPropertyById, logAudit, updateDesignerProperty } from './db.js';
import { InvalidDesignerPatch, parseDesignerPatch } from './designerPatch.js';
import { validateTvAppearance } from './tvAppearance.js';
import { compatibleDesignerGuide, compatibleDesignerList } from './designerView.js';
import { designerGuideStorageSafe, projectStoredDesignerView } from './designerGuideStorage.js';
import { designerListStorageSafe } from './designerListStorage.js';
import { getDesignerIdentity } from './designerIdentity.js';

export class DesignerSaveForbidden extends Error {
  constructor() { super('Designer access denied'); }
}

export class DesignerSaveConflict extends Error {
  constructor() { super('Designer settings have changed'); }
}

/**
 * Inert internal preparation, not an API. actorId MUST come from verified user
 * credentials, never a request body. No authenticated designer role exists yet.
 * expected must contain exactly the changed fields as observed when editing began.
 * Caller must publish an update ONLY AFTER this function returns; this function
 * never opens a stream or broadcasts. Resource references cannot be edited here;
 * existing hidden references are preserved. List fields conflict as a whole.
 */
export function saveDesignerTextPatch(actorId: string, propertyId: string, input: unknown, expected: unknown) {
  const db = getDb();
  if (db.isTransaction) throw new Error('Designer save must own its transaction');
  db.exec('BEGIN IMMEDIATE');
  try {
    const view = saveDesignerTextPatchInTransaction(actorId, propertyId, input, expected);
    db.exec('COMMIT');
    return view;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Caller owns the write transaction and must verify credentials inside it. */
export function saveDesignerTextPatchInTransaction(actorId: string, propertyId: string, input: unknown, expected: unknown) {
  const db = getDb();
  if (!db.isTransaction) throw new Error('Designer save requires a transaction');
  // Read fresh identity and scope under the same write transaction as the change.
  if (getDesignerIdentity(actorId)?.propertyId !== propertyId) throw new DesignerSaveForbidden();
  return applyReviewedDesignerPatchInTransaction(actorId, propertyId, input, expected);
}

/** Internal shared writer. Caller MUST authorize actor and property in the same write transaction. */
export function applyReviewedDesignerPatchInTransaction(actorId: string, propertyId: string, input: unknown, expected: unknown) {
  const db = getDb();
  if (!db.isTransaction) throw new Error('Reviewed save requires a transaction');
  const patch = parseDesignerPatch(input);
  const baseline = parseDesignerPatch(expected);
  const keys = Object.keys(patch).sort();
  if (!isDeepStrictEqual(keys, Object.keys(baseline).sort())) throw new DesignerSaveConflict();
  const current = getPropertyById(propertyId);
  if (!current) throw new DesignerSaveForbidden();
  // Never replace a stored guide list through a lossy or invalid projection.
  if (keys.some(key => key === 'guestGuide' || key === 'customGuide') &&
      (!compatibleDesignerGuide(current.guestGuide, 'guestGuide') || !compatibleDesignerGuide(current.customGuide, 'customGuide') || !designerGuideStorageSafe(current))) {
    throw new InvalidDesignerPatch('Stored guide requires review');
  }
  for (const field of ['amenities', 'houseRules', 'checkoutChecklist'] as const) {
    if (keys.includes(field) && (!compatibleDesignerList(current[field], field) || !designerListStorageSafe(current, field, db))) {
      throw new InvalidDesignerPatch('Stored list requires review');
    }
  }
  const projected = projectStoredDesignerView(current) as unknown as Record<string, unknown>;
  const expectedFields = baseline as Record<string, unknown>;
  if (keys.some(key => !isDeepStrictEqual(projected[key], expectedFields[key]))) throw new DesignerSaveConflict();
  if (Object.hasOwn(patch, 'tvAppearance')) {
    const existing = current.tvAppearance ?? null;
    if (!validateTvAppearance(existing)) throw new InvalidDesignerPatch('Invalid stored appearance');
    const hiddenImage = existing?.ornamentImageId;
    const hiddenFonts = existing?.customFonts;
    const hasHiddenFonts = Boolean(hiddenFonts && Object.keys(hiddenFonts).length);
    if (patch.tvAppearance === null && (hiddenImage || hasHiddenFonts)) {
      // A blanket reset would silently delete assets the designer cannot see.
      throw new InvalidDesignerPatch('Protected references prevent full reset');
    }
    if (patch.tvAppearance) {
      if (patch.tvAppearance.ornamentStyle === 'custom' && !hiddenImage) throw new InvalidDesignerPatch('Custom image not selected');
      patch.tvAppearance = { ...patch.tvAppearance, ...(hiddenImage ? { ornamentImageId: hiddenImage } : {}), ...(hasHiddenFonts ? { customFonts: hiddenFonts } : {}) };
    }
  }
  const property = updateDesignerProperty(propertyId, patch);
  if (!property) throw new DesignerSaveForbidden();
  // Log field names only, never their values, tokens, Wi-Fi or guest data.
  logAudit({ actor: actorId, action: 'DESIGNER_UPDATE', propertyId, details: JSON.stringify({ fields: Object.keys(patch).sort() }) });
  return projectStoredDesignerView(property);
}
