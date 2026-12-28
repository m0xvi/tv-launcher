import { getDb, logAudit, updateProperty } from './db.js';
import { parseDesignerPatch } from './designerPatch.js';
import { projectDesignerView } from './designerView.js';

export class DesignerSaveForbidden extends Error {
  constructor() { super('Designer access denied'); }
}

/**
 * Inert internal preparation, not an API. actorId MUST come from verified user
 * credentials, never a request body. No authenticated designer role exists yet.
 * Caller must implement concurrency/version checks and publish an update ONLY
 * AFTER this function returns; this function never opens a stream or broadcasts.
 * This partial writer intentionally excludes appearance/media and font changes.
 */
export function saveDesignerTextPatch(actorId: string, propertyId: string, input: unknown) {
  const db = getDb();
  if (db.isTransaction) throw new Error('Designer save must own its transaction');
  db.exec('BEGIN IMMEDIATE');
  try {
    // Read fresh identity and scope under the same write transaction as the change.
    const authorized = db.prepare(`
      SELECT u.id FROM users u JOIN properties p ON p.id = u.property_id
      WHERE u.id = ? AND u.is_active = 1 AND u.role = 'designer'
        AND u.property_id = ? AND p.archived_at IS NULL
    `).get(actorId, propertyId);
    if (!authorized) throw new DesignerSaveForbidden();
    const patch = parseDesignerPatch(input);
    const property = updateProperty(propertyId, patch);
    if (!property) throw new DesignerSaveForbidden();
    // Log field names only, never their values, tokens, Wi-Fi or guest data.
    logAudit({ actor: actorId, action: 'DESIGNER_UPDATE', propertyId, details: JSON.stringify({ fields: Object.keys(patch).sort() }) });
    const view = projectDesignerView(property);
    db.exec('COMMIT');
    return view;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
