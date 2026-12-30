import express from 'express';
import { reencodeUploadedImage } from '../server/images.js';
import { createLabDesignerSessionRouter, type LabSessionPolicy } from './designer-session-router.js';
import { createLabDesignerSessionMediaRouter } from './designer-session-media-router.js';
import { createDesignerSessionFontRouter } from './designer-session-font-router.js';
import { issueGenerationLabSession, revokeGenerationLabSession, verifyGenerationLabSession, type LabGenerationSource } from './designer-session-generation.js';
import { createLabLoginLimiter } from './designer-login-limiter.js';

/**
 * Synthetic experiment only. No real generation source, network hardening,
 * coordinated restore, production migration, or mount in createApp is supplied.
 * Do not mount older JWT/unbound routers alongside this experiment.
 */
export function createGenerationLabPolicy(source: LabGenerationSource): LabSessionPolicy {
  if (!source || typeof source.readCurrent !== 'function') throw new Error('Generation source required');
  return {
    issue: (db, userId) => issueGenerationLabSession(db, source, userId),
    verify: (db, token) => {
      if (db.isTransaction) return verifyGenerationLabSession(db, source, token);
      try {
        db.exec('BEGIN');
        try { const result = verifyGenerationLabSession(db, source, token); db.exec('COMMIT'); return result; }
        catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
      } catch { return null; }
    },
    revoke: (db, token) => revokeGenerationLabSession(db, source, token),
  };
}
export function createGenerationLabRouter(source: LabGenerationSource, onCommitted: (propertyId: string) => Promise<void>, encodeImage = reencodeUploadedImage, limiterClock?: () => number) {
  if (typeof onCommitted !== 'function') throw new Error('Delivery required');
  const policy = createGenerationLabPolicy(source);
  const router = express.Router();
  // Place the limiter before JSON parsing or password hashing.
  router.post('/login', createLabLoginLimiter(limiterClock));
  router.use('/', createLabDesignerSessionMediaRouter(onCommitted, encodeImage, policy.verify));
  router.use('/', createDesignerSessionFontRouter(policy.verify, onCommitted));
  router.use('/', createLabDesignerSessionRouter(onCommitted, policy));
  return router;
}
