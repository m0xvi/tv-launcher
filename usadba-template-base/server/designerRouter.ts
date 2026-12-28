import express from 'express';
import { getPropertyById } from './db.js';
import { designerRequestIdentity } from './designerIdentity.js';
import { InvalidDesignerPatch } from './designerPatch.js';
import { DesignerSaveConflict, DesignerSaveForbidden, saveDesignerTextPatch } from './designerSave.js';
import { projectStoredDesignerView } from './designerGuideStorage.js';

/**
 * Test-only integration candidate: NOT mounted by createApp and not a completed API.
 * No designer accounts exist in the shipped schema. onCommitted must publish only
 * the specified hotel's update, after commit, and must not log sensitive values.
 */
export function createDesignerRouter(onCommitted: (propertyId: string) => Promise<void>) {
  const router = express.Router();
  router.use((_, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  // Revalidate bearer, active role, exact hotel and sole membership on every use.
  const identity = designerRequestIdentity;

  router.get('/view', (req, res) => {
    const who = identity(req);
    if (!who) { res.status(401).json({ error: 'Designer access required' }); return; }
    const property = getPropertyById(who.propertyId);
    if (!property) { res.status(401).json({ error: 'Designer access required' }); return; }
    res.json(projectStoredDesignerView(property));
  });

  router.put('/view', async (req, res) => {
    const who = identity(req);
    if (!who) { res.status(401).json({ error: 'Designer access required' }); return; }
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype ||
        Object.keys(body).length !== 2 || !Object.hasOwn(body, 'patch') || !Object.hasOwn(body, 'expected')) {
      res.status(400).json({ error: 'Invalid request' }); return;
    }
    const { patch, expected } = body as { patch: unknown; expected: unknown };
    let saved;
    try {
      saved = saveDesignerTextPatch(who.id, who.propertyId, patch, expected);
    } catch (error) {
      if (error instanceof DesignerSaveConflict) { res.status(409).json({ error: 'Settings changed' }); return; }
      if (error instanceof InvalidDesignerPatch) { res.status(400).json({ error: 'Invalid request' }); return; }
      if (error instanceof DesignerSaveForbidden) { res.status(401).json({ error: 'Designer access required' }); return; }
      res.status(500).json({ error: 'Save failed' }); return;
    }
    // A delivery error cannot undo a committed write. Report it distinctly so a
    // client does not falsely claim nothing was saved or blindly retry the patch.
    let liveUpdate: 'requested' | 'failed' = 'requested';
    try { await onCommitted(who.propertyId); } catch { liveUpdate = 'failed'; }
    // Identity may have changed while delivery awaited; never return the old hotel's data.
    const current = identity(req);
    if (!current || current.id !== who.id || current.propertyId !== who.propertyId) {
      res.status(401).json({ error: 'Designer access required' }); return;
    }
    res.json({ view: saved, liveUpdate });
  });
  return router;
}
