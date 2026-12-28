import express from 'express';
import { hashPassword, issueUserToken, verifyPassword } from './auth.js';
import { findUserByEmail, getDb, logAudit } from './db.js';
import { getDesignerIdentity } from './designerIdentity.js';

/** Laboratory-only router, never mounted in createApp. The role is not enabled. */
const WINDOW_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const MAX_IPS = 10_000;
const BODY_LIMIT = '4kb';
// Match the normal password verification work even for an unknown account.
const DUMMY_HASH = hashPassword('designer-login-unused-test-sentinel');

type Attempt = { count: number; expiresAt: number };
export function createDesignerLoginRouter() {
  const router = express.Router();
  const attempts = new Map<string, Attempt>();
  let nextPrune = 0;
  const parse = express.json({ limit: BODY_LIMIT, strict: true, type: 'application/json' });
  router.use((_, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Pragma', 'no-cache'); res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  router.post('/login', (req, res, next) => {
    // The lab limiter assumes the peer IP, never untrusted forwarded headers.
    // A real reverse proxy needs a separately reviewed deployment-wide limiter.
    if (req.app.get('trust proxy') !== false) { res.status(503).json({ error: 'Login unavailable' }); return; }
    const now = Date.now(); const ip = req.ip;
    if (!ip) { res.status(503).json({ error: 'Login unavailable' }); return; }
    if (now >= nextPrune) {
      for (const [key, value] of attempts) if (value.expiresAt <= now) attempts.delete(key);
      nextPrune = now + 60_000;
    }
    let item = attempts.get(ip);
    if (item && item.expiresAt <= now) { attempts.delete(ip); item = undefined; }
    if (!item) {
      if (attempts.size >= MAX_IPS) { res.status(503).json({ error: 'Login unavailable' }); return; }
      item = { count: 0, expiresAt: now + WINDOW_MS }; attempts.set(ip, item);
    }
    if (item.count >= MAX_ATTEMPTS) { res.status(429).json({ error: 'Try again later' }); return; }
    item.count++;
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) {
      res.status(400).json({ error: 'Invalid request' }); return;
    }
    parse(req, res, error => {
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
      const passwordOk = verifyPassword(password, candidate?.passwordHash ?? DUMMY_HASH);
      if (!candidate || !passwordOk || String(candidate.role) !== 'designer') {
        res.status(401).json({ error: 'Invalid email or password' }); return;
      }
      const db = getDb();
      if (db.isTransaction) { res.status(503).json({ error: 'Login unavailable' }); return; }
      db.exec('BEGIN IMMEDIATE');
      let token: string | undefined;
      try {
        // Recheck scope, revocation, membership and password hash under the write lock.
        const identity = getDesignerIdentity(candidate.id);
        const unchanged = db.prepare('SELECT 1 FROM users WHERE id = ? AND password_hash = ? AND lower(email) = lower(?)').get(candidate.id, candidate.passwordHash, candidate.email);
        if (!identity || !unchanged || identity.propertyId !== candidate.propertyId) {
          db.exec('ROLLBACK'); res.status(401).json({ error: 'Invalid email or password' }); return;
        }
        token = issueUserToken(candidate);
        logAudit({ actor: identity.id, action: 'DESIGNER_LOGIN', propertyId: identity.propertyId });
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
      res.json({ token });
    } catch { res.status(503).json({ error: 'Login unavailable' }); }
  });
  return router;
}
