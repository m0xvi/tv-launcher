import type express from 'express';
import { verifyUserToken } from './auth.js';
import { getDb } from './db.js';

/** Experimental scope check. A bearer token proves identity only; this reads the
 * live account and sole membership again. Call under the same transaction as writes. */
export function getDesignerIdentity(userId: string): { id: string; propertyId: string } | null {
  if (!userId) return null;
  const row = getDb().prepare(`SELECT u.id, u.property_id FROM users u
    JOIN properties p ON p.id = u.property_id AND p.archived_at IS NULL
    JOIN roles r ON r.id = u.role_id AND r.id = 'role-designer' AND r.name = 'designer' AND r.permissions_json = '[]'
    JOIN property_memberships m ON m.user_id = u.id AND m.property_id = u.property_id AND m.role_id = r.id
    WHERE u.id = ? AND u.role = 'designer' AND u.is_active = 1
      AND (SELECT count(*) FROM property_memberships all_members WHERE all_members.user_id = u.id) = 1`).get(userId) as { id: string; property_id: string } | undefined;
  return row ? { id: row.id, propertyId: row.property_id } : null;
}

export function designerRequestIdentity(req: express.Request): { id: string; propertyId: string } | null {
  const header = req.headers.authorization || '';
  const user = header.startsWith('Bearer ') ? verifyUserToken(header.slice(7).trim()) : null;
  return user && typeof user.sub === 'string' ? getDesignerIdentity(user.sub) : null;
}
