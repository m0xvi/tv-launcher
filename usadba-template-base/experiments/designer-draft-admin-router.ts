import express from 'express';
import { verifyUserToken } from '../server/auth.js';
import { getDb, getPropertyById, logAudit } from '../server/db.js';
import { projectStoredDesignerView } from '../server/designerGuideStorage.js';
import { applyReviewedDesignerPatchInTransaction, DesignerSaveConflict, DesignerSaveForbidden } from '../server/designerSave.js';
import { approveDesignerDraft, rejectDesignerDraft, listDesignerDrafts, DraftTemplateConflict, DraftTemplateInvalid, DraftTemplateNotFound } from '../server/designerDraftTemplates.js';
import { InvalidDesignerPatch } from '../server/designerPatch.js';
import { applyReviewedDesignerFontsInTransaction, DesignerFontConflict, DesignerFontInvalid, DesignerFontDenied } from '../server/designerFontSelection.js';
import { InvalidDraftVisual, validateDraftVisualResources } from '../server/designerDraftVisual.js';
import { applyPublishedSceneChanges, PublishedScenesConflict, PublishedScenesInvalid } from '../server/designerPublishedScenes.js';
import { prepareReviewedDesignerImagesInTransaction, DesignerImageConflict, DesignerImageInvalid, DesignerImageDenied } from '../server/designerImageSelection.js';

/** Candidate only; not mounted by the application. Publish only after commit. */
export function createDesignerDraftAdminRouter(onCommitted: (propertyId: string) => Promise<void>) {
  const router = express.Router();
  router.use((_, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  function admin(req: express.Request, propertyId: string) {
    const header = req.headers.authorization || '';
    const user = header.startsWith('Bearer ') ? verifyUserToken(header.slice(7).trim()) : null;
    if (!user || (user.role !== 'super_admin' && user.role !== 'manager')) return null;
    const row = getDb().prepare(`SELECT u.id FROM users u JOIN properties p ON p.id=? AND p.archived_at IS NULL
      WHERE u.id=? AND u.is_active=1 AND (u.role='super_admin' OR (u.role='manager' AND u.property_id=p.id))`).get(propertyId, user.sub);
    return row ? user : null;
  }
  const fail = (res: express.Response, error: unknown) => res.status(error instanceof DraftTemplateNotFound ? 404 : error instanceof DraftTemplateConflict || error instanceof DesignerSaveConflict || error instanceof DesignerFontConflict || error instanceof DesignerFontInvalid || error instanceof DesignerImageConflict || error instanceof DesignerImageInvalid || error instanceof InvalidDraftVisual || error instanceof PublishedScenesConflict || error instanceof PublishedScenesInvalid ? 409 : error instanceof DraftTemplateInvalid || error instanceof InvalidDesignerPatch ? 400 : error instanceof DesignerSaveForbidden || error instanceof DesignerFontDenied || error instanceof DesignerImageDenied ? 403 : 503).json({ error: 'Review unavailable' });
  router.get('/properties/:propertyId/designer-drafts', (req, res) => {
    const db = getDb();
    try { db.exec('BEGIN'); try {
      if (!admin(req, req.params.propertyId)) { db.exec('ROLLBACK'); res.status(403).end(); return; }
      const drafts = listDesignerDrafts(db, req.params.propertyId).filter(draft => draft.status !== 'draft');
      db.exec('COMMIT'); res.json({ drafts });
    } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; } } catch (e) { fail(res, e); }
  });
  router.post('/properties/:propertyId/designer-drafts/:id/:action', (req, res, next) => {
    if (!admin(req, req.params.propertyId)) { res.status(403).end(); return; }
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) { res.status(400).end(); return; }
    express.json({ limit: '4kb', strict: true })(req, res, err => { if (err) { res.status(400).end(); return; } next(); });
  }, async (req, res) => {
    const { propertyId, id, action } = req.params;
    if ((action !== 'approve' && action !== 'reject') || !req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).join(',') !== 'revision' || !Number.isSafeInteger(req.body.revision)) { res.status(400).end(); return; }
    const db = getDb(); let result;
    try { db.exec('BEGIN IMMEDIATE'); try {
      const user = admin(req, propertyId); if (!user) { db.exec('ROLLBACK'); res.status(403).end(); return; }
      if (action === 'approve') {
        result = approveDesignerDraft(db, propertyId, id, req.body.revision,
          () => { const property = getPropertyById(propertyId); if (!property) throw new DraftTemplateNotFound(); return projectStoredDesignerView(property) as unknown as Record<string, unknown>; },
          (patch, baseline) => { applyReviewedDesignerPatchInTransaction(user.sub, propertyId, patch, baseline); },
          (fonts, baseline) => { applyReviewedDesignerFontsInTransaction(user.sub, propertyId, fonts, baseline); },
          (images, baseline) => prepareReviewedDesignerImagesInTransaction(user.sub, propertyId, images, baseline),
          db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='designer_published_scenes'").get()
            ? (scenes, baseline) => { applyPublishedSceneChanges(db, propertyId, scenes, baseline, next => validateDraftVisualResources(propertyId, { scenes: next, fonts: {}, images: {} })); }
            : undefined);
      } else result = rejectDesignerDraft(db, propertyId, id, req.body.revision);
      logAudit({ actor: user.sub, action: action === 'approve' ? 'DESIGNER_DRAFT_APPROVED' : 'DESIGNER_DRAFT_REJECTED', propertyId });
      db.exec('COMMIT');
    } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; } } catch (e) { fail(res, e); return; }
    let liveUpdate: 'requested' | 'failed' | 'not_requested' = 'not_requested';
    if (action === 'approve') { try { await onCommitted(propertyId); liveUpdate = 'requested'; } catch { liveUpdate = 'failed'; } }
    if (!admin(req, propertyId)) { res.status(403).end(); return; }
    res.json({ draft: result, liveUpdate });
  });
  return router;
}
