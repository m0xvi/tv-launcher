import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { hashPassword, verifyPassword } from '../server/auth.js';
import { findUserByEmail, getDb, getPropertyById, logAudit } from '../server/db.js';
import { projectStoredDesignerView } from '../server/designerGuideStorage.js';
import { InvalidDesignerPatch } from '../server/designerPatch.js';
import { DesignerSaveConflict, DesignerSaveForbidden, saveDesignerTextPatchInTransaction } from '../server/designerSave.js';
import { issueLabDesignerSession, revokeLabDesignerSession, verifyLabDesignerSession } from './designer-session-service.js';

/**
 * Synthetic HTTP experiment only. Never mounted by createApp. No production
 * rate limiting, proxy policy, CSRF/cookie policy or media support.
 */
const DUMMY_HASH = hashPassword('unused-laboratory-login-sentinel');
function bearer(req: express.Request): string {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}
export type LabSessionPolicy = {
  issue(db: DatabaseSync, userId: string): string;
  verify(db: DatabaseSync, token: string): { id: string; propertyId: string } | null;
  revoke(db: DatabaseSync, token: string): boolean;
};
const legacyPolicy: LabSessionPolicy = { issue: issueLabDesignerSession, verify: verifyLabDesignerSession, revoke: revokeLabDesignerSession };
export function createLabDesignerSessionRouter(onCommitted?: (propertyId: string) => Promise<void>, policy: LabSessionPolicy = legacyPolicy) {
  const router = express.Router();
  router.use((_, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('Pragma', 'no-cache'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  router.post('/login', (req, res, next) => {
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) { res.status(400).json({ error: 'Invalid request' }); return; }
    express.json({ limit: '4kb', strict: true })(req, res, error => {
      if (error) { res.status((error as { type?: string }).type === 'entity.too.large' ? 413 : 400).json({ error: 'Invalid request' }); return; }
      next();
    });
  }, (req, res) => {
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype ||
        Object.keys(body).length !== 2 || !Object.hasOwn(body, 'email') || !Object.hasOwn(body, 'password')) {
      res.status(400).json({ error: 'Invalid request' }); return;
    }
    const { email, password } = body as { email: unknown; password: unknown };
    if (typeof email !== 'string' || !email.trim() || email.length > 254 || typeof password !== 'string' || !password || password.length > 256) {
      res.status(400).json({ error: 'Invalid request' }); return;
    }
    try {
      const candidate = findUserByEmail(email.trim());
      const valid = verifyPassword(password, candidate?.passwordHash ?? DUMMY_HASH);
      if (!candidate || !valid || String(candidate.role) !== 'designer') { res.status(401).json({ error: 'Invalid email or password' }); return; }
      const db = getDb(); if (db.isTransaction) throw new Error('Transaction unavailable');
      db.exec('BEGIN IMMEDIATE');
      let token: string;
      try {
        const unchanged = db.prepare('SELECT 1 FROM users WHERE id=? AND password_hash=? AND lower(email)=lower(?)').get(candidate.id, candidate.passwordHash, candidate.email);
        if (!unchanged) { db.exec('ROLLBACK'); res.status(401).json({ error: 'Invalid email or password' }); return; }
        token = policy.issue(db, candidate.id);
        const identity = policy.verify(db, token);
        if (!identity || identity.propertyId !== candidate.propertyId) throw new Error('Identity unavailable');
        logAudit({ actor: identity.id, action: 'DESIGNER_LAB_LOGIN', propertyId: identity.propertyId });
        db.exec('COMMIT');
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
      res.json({ token });
    } catch { res.status(503).json({ error: 'Login unavailable' }); }
  });
  router.get('/view', (req, res) => {
    const db = getDb();
    try {
      if (db.isTransaction) throw new Error('Transaction unavailable');
      db.exec('BEGIN');
      try {
        const who = policy.verify(db, bearer(req));
        const property = who && getPropertyById(who.propertyId);
        if (!property) { db.exec('ROLLBACK'); res.status(401).json({ error: 'Designer access required' }); return; }
        const view = projectStoredDesignerView(property);
        db.exec('COMMIT'); res.json(view);
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    } catch { res.status(503).json({ error: 'View unavailable' }); }
  });
  router.put('/view', (req, res, next) => {
    if (!policy.verify(getDb(), bearer(req))) { res.status(401).json({ error: 'Designer access required' }); return; }
    if (!onCommitted) { res.status(503).json({ error: 'Update delivery unavailable' }); return; }
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) { res.status(400).json({ error: 'Invalid request' }); return; }
    express.json({ limit: '256kb', strict: true })(req, res, error => {
      if (error) { res.status((error as { type?: string }).type === 'entity.too.large' ? 413 : 400).json({ error: 'Invalid request' }); return; }
      next();
    });
  }, async (req, res) => {
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype ||
        Object.keys(body).length !== 2 || !Object.hasOwn(body, 'patch') || !Object.hasOwn(body, 'expected')) {
      res.status(400).json({ error: 'Invalid request' }); return;
    }
    const { patch, expected } = body as { patch: unknown; expected: unknown };
    const db = getDb(); const token = bearer(req);
    let who: { id: string; propertyId: string }; let view;
    try {
      if (db.isTransaction) throw new Error('Transaction unavailable');
      db.exec('BEGIN IMMEDIATE');
      try {
        const identity = policy.verify(db, token);
        if (!identity) throw new DesignerSaveForbidden();
        who = identity;
        view = saveDesignerTextPatchInTransaction(who.id, who.propertyId, patch, expected);
        db.exec('COMMIT');
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    } catch (error) {
      const status = error instanceof DesignerSaveForbidden ? 401 : error instanceof DesignerSaveConflict ? 409 : error instanceof InvalidDesignerPatch ? 400 : 503;
      res.status(status).json({ error: status === 401 ? 'Designer access required' : status === 409 ? 'Settings changed' : status === 400 ? 'Invalid request' : 'Save unavailable' }); return;
    }
    let liveUpdate: 'requested' | 'failed' = 'requested';
    try { await onCommitted!(who.propertyId); } catch { liveUpdate = 'failed'; }
    const current = policy.verify(db, token);
    if (!current || current.id !== who.id || current.propertyId !== who.propertyId) { res.status(401).json({ error: 'Designer access required' }); return; }
    res.json({ view, liveUpdate });
  });
  router.post('/logout', (req, res) => {
    const db = getDb();
    try {
      if (db.isTransaction) throw new Error('Transaction unavailable');
      db.exec('BEGIN IMMEDIATE');
      try {
        const token = bearer(req); const who = policy.verify(db, token);
        if (!who || !policy.revoke(db, token)) { db.exec('ROLLBACK'); res.status(401).json({ error: 'Designer access required' }); return; }
        logAudit({ actor: who.id, action: 'DESIGNER_LAB_LOGOUT', propertyId: who.propertyId });
        db.exec('COMMIT'); res.status(204).end();
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    } catch { res.status(503).json({ error: 'Logout unavailable' }); }
  });
  return router;
}
