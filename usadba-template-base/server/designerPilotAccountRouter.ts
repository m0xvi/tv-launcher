import express from 'express';
import { requireAuth, type AuthedRequest } from './auth.js';
import { createDesignerAccount, listDesignerAccounts, revokeDesignerAccount, DesignerAccountDenied, DesignerAccountInvalid } from './designerAccounts.js';

/** Pilot candidate; mounted only with an explicitly injected test router.
 * Authentication precedes parsing. Service rechecks hotel and actor in transaction. */
export function createDesignerPilotAccountRouter() {
  const router = express.Router();
  router.use((_, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  router.get('/:propertyId', requireAuth(['super_admin', 'manager']), (req: AuthedRequest, res) => {
    if (Object.keys(req.query).length) { res.status(400).json({ error: 'Invalid request' }); return; }
    try { res.json({ accounts: listDesignerAccounts(req.user!.sub, req.params.propertyId) }); }
    catch (error) {
      if (error instanceof DesignerAccountDenied) { res.status(404).json({ error: 'Unavailable' }); return; }
      res.status(503).json({ error: 'Unavailable' });
    }
  });
  router.post('/:propertyId', requireAuth(['super_admin', 'manager']), (req, res, next) => {
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) { res.status(400).json({ error: 'Invalid request' }); return; }
    express.json({ limit: '4kb', strict: true })(req, res, error => {
      if (error) { res.status((error as {type?: string}).type === 'entity.too.large' ? 413 : 400).json({ error: 'Invalid request' }); return; }
      next();
    });
  }, (req: AuthedRequest, res) => {
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype ||
        Object.keys(body).sort().join(',') !== 'email,name,password') { res.status(400).json({ error: 'Invalid request' }); return; }
    try {
      const account = createDesignerAccount(req.user!.sub, req.params.propertyId, body as {email: string; name: string; password: string});
      res.status(201).json(account);
    } catch (error) {
      if (error instanceof DesignerAccountDenied) { res.status(404).json({ error: 'Unavailable' }); return; }
      if (error instanceof DesignerAccountInvalid) { res.status(400).json({ error: 'Invalid request' }); return; }
      res.status(503).json({ error: 'Unavailable' });
    }
  });
  router.delete('/:propertyId/:userId', requireAuth(['super_admin', 'manager']), (req: AuthedRequest, res) => {
    if (Object.keys(req.query).length) { res.status(400).json({ error: 'Invalid request' }); return; }
    try {
      if (!revokeDesignerAccount(req.user!.sub, req.params.propertyId, req.params.userId)) { res.status(404).json({ error: 'Unavailable' }); return; }
      res.status(204).end();
    } catch (error) {
      if (error instanceof DesignerAccountDenied) { res.status(404).json({ error: 'Unavailable' }); return; }
      res.status(503).json({ error: 'Unavailable' });
    }
  });
  return router;
}
