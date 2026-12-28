import express from 'express';
import { getDb } from '../server/db.js';
import { createDesignerMediaRouter } from '../server/designerMediaRouter.js';
import { reencodeUploadedImage } from '../server/images.js';
import { verifyLabDesignerSession } from './designer-session-service.js';
import type { LabSessionPolicy } from './designer-session-router.js';

/** Synthetic experiment only: never mounted in createApp. */
export function createLabDesignerSessionMediaRouter(
  onCommitted: (propertyId: string) => Promise<void>,
  encodeImage: typeof reencodeUploadedImage = reencodeUploadedImage,
  verify: LabSessionPolicy['verify'] = verifyLabDesignerSession,
) {
  const router = express.Router();
  const identity = (req: express.Request) => {
    const header = req.headers.authorization || '';
    return verify(getDb(), header.startsWith('Bearer ') ? header.slice(7).trim() : '');
  };
  router.use((_, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  router.put('/selection/:target', (req, res, next) => {
    if (!identity(req)) { res.status(401).json({ error: 'Designer access required' }); return; }
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) { res.status(400).json({ error: 'Invalid request' }); return; }
    express.json({ limit: '16kb', strict: true })(req, res, error => {
      if (error) { res.status((error as { type?: string }).type === 'entity.too.large' ? 413 : 400).json({ error: 'Invalid request' }); return; }
      next();
    });
  });
  router.use(createDesignerMediaRouter(encodeImage, onCommitted, identity));
  return router;
}
