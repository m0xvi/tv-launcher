import crypto from 'node:crypto';
import { hashPassword } from './auth.js';
import { getDb, logAudit, validateAdminPassword } from './db.js';

/** Unmounted account-service candidate. actorId must come from verified auth. */
export class DesignerAccountDenied extends Error { constructor() { super('Account operation denied'); } }
export class DesignerAccountInvalid extends Error { constructor() { super('Invalid account details'); } }
export class DesignerAccountUnavailable extends Error { constructor() { super('Account creation unavailable'); } }

function permitted(actorId: string, propertyId: string, requireActiveProperty: boolean): boolean {
  const row = getDb().prepare(`
    SELECT u.id FROM users u JOIN properties p ON p.id = ?
    WHERE u.id = ? AND u.is_active = 1 AND (u.role = 'super_admin' OR (u.role = 'manager' AND u.property_id = p.id))
      AND (? = 0 OR p.archived_at IS NULL)
  `).get(propertyId, actorId, requireActiveProperty ? 1 : 0);
  return Boolean(row);
}
function transaction<T>(operation: () => T): T {
  const db = getDb();
  if (db.isTransaction) throw new Error('Account operation must own its transaction');
  db.exec('BEGIN IMMEDIATE');
  try { const result = operation(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

/**
 * Creates a designer only if a future migration has explicitly seeded the role.
 * Password hashes never leave the server. No onboarding, email delivery, token,
 * external route or UI is supplied. Hashing is followed by rechecking all rights
 * in the write transaction so a revocation while hashing cannot grant access.
 */
export function createDesignerAccount(actorId: string, propertyId: string, input: { email: string; name: string; password: string }) {
  if (!permitted(actorId, propertyId, true)) throw new DesignerAccountDenied();
  if (!input || typeof input.email !== 'string' || typeof input.name !== 'string' || typeof input.password !== 'string') throw new DesignerAccountInvalid();
  const email = input.email.trim().toLowerCase(); const name = input.name.trim();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email) ||
      !name || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name) ||
      input.password.length > 256 || validateAdminPassword(input.password, true)) throw new DesignerAccountInvalid();
  const passwordHash = hashPassword(input.password);
  return transaction(() => {
    if (!permitted(actorId, propertyId, true)) throw new DesignerAccountDenied();
    const db = getDb();
    const role = db.prepare("SELECT id FROM roles WHERE id = 'role-designer' AND name = 'designer' AND permissions_json = '[]'").get();
    if (!role) throw new DesignerAccountUnavailable();
    if (db.prepare('SELECT 1 FROM users WHERE lower(email) = ?').get(email)) throw new DesignerAccountInvalid();
    const id = `usr-${crypto.randomUUID()}`; const createdAt = new Date().toISOString();
    db.prepare(`INSERT INTO users (id,email,name,role,role_id,property_id,password_hash,is_active,created_at)
      VALUES (?, ?, ?, 'designer', 'role-designer', ?, ?, 1, ?)`).run(id, email, name, propertyId, passwordHash, createdAt);
    db.prepare(`INSERT INTO property_memberships (id,user_id,property_id,role_id,created_at)
      VALUES (?, ?, ?, 'role-designer', ?)`).run(`pm-${crypto.randomUUID()}`, id, propertyId, createdAt);
    logAudit({ actor: actorId, action: 'DESIGNER_ACCOUNT_CREATED', propertyId, details: JSON.stringify({ userId: id }) });
    return { id, email, name, role: 'designer' as const, propertyId, createdAt };
  });
}

/** Return only designer account metadata within the authorized hotel. */
export function listDesignerAccounts(actorId: string, propertyId: string) {
  const db = getDb();
  if (db.isTransaction) throw new DesignerAccountUnavailable();
  db.exec('BEGIN');
  try {
    if (!permitted(actorId, propertyId, false)) throw new DesignerAccountDenied();
    const rows = db.prepare("SELECT id,email,name,is_active,created_at FROM users WHERE property_id=? AND role='designer' ORDER BY created_at,id LIMIT 1001").all(propertyId) as Array<{id: string; email: string; name: string; is_active: number; created_at: string}>;
    if (rows.length > 1000) throw new DesignerAccountUnavailable();
    const result = rows.map(row => ({ id: row.id, email: row.email, name: row.name, active: row.is_active === 1, createdAt: row.created_at }));
    db.exec('COMMIT'); return result;
  } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
}

/** Deactivate only a designer in the authorized hotel; existing tokens lose access on next check. */
export function revokeDesignerAccount(actorId: string, propertyId: string, targetId: string): boolean {
  return transaction(() => {
    if (!permitted(actorId, propertyId, false)) throw new DesignerAccountDenied();
    const result = getDb().prepare("UPDATE users SET is_active = 0 WHERE id = ? AND property_id = ? AND role = 'designer' AND is_active = 1").run(targetId, propertyId);
    if (Number(result.changes) !== 1) return false;
    logAudit({ actor: actorId, action: 'DESIGNER_ACCOUNT_REVOKED', propertyId, details: JSON.stringify({ userId: targetId }) });
    return true;
  });
}
