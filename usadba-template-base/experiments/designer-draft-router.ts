import express from 'express';
import { getDb, getPropertyById, logAudit } from '../server/db.js';
import { projectStoredDesignerView } from '../server/designerGuideStorage.js';
import { parseDesignerPatch, InvalidDesignerPatch } from '../server/designerPatch.js';
import { createDesignerDraft, deleteDesignerDraft, listDesignerDrafts, submitDesignerDraft, updateDesignerDraft, updateDesignerDraftVisual, DraftTemplateConflict, DraftTemplateInvalid, DraftTemplateNotFound } from '../server/designerDraftTemplates.js';
import { InvalidDraftVisual, parseDraftVisual, validateDraftVisualResources } from '../server/designerDraftVisual.js';
import { readDesignerFontsInTransaction } from '../server/designerFontSelection.js';
import { parseSceneChanges, readPublishedScenes } from '../server/designerPublishedScenes.js';
import { isDeepStrictEqual } from 'node:util';
import { readDesignerImageSelectionInTransaction, parseDesignerImageBaseline, DesignerImageInvalid, type DesignerImageBaseline } from '../server/designerImageSelection.js';
import type { LabSessionPolicy } from './designer-session-router.js';

/** Candidate router only. Do not mount alongside live-writing designer routes. */
export function createDesignerDraftRouter(verify: LabSessionPolicy['verify']) {
  const router = express.Router();
  const identity = (req: express.Request) => {
    const header = req.headers.authorization || '';
    return verify(getDb(), header.startsWith('Bearer ') ? header.slice(7).trim() : '');
  };
  const exact = (body: unknown, fields: string[]): body is Record<string, unknown> => Boolean(body && typeof body === 'object' && !Array.isArray(body) && Object.getPrototypeOf(body) === Object.prototype && Object.keys(body).sort().join(',') === [...fields].sort().join(','));
  const snapshot = (propertyId: string, input: unknown) => {
    const property = getPropertyById(propertyId); if (!property) throw new DraftTemplateNotFound();
    const content = parseDesignerPatch(input); const view = projectStoredDesignerView(property);
    const fields = Object.keys(content);
    if ((view.guideReadOnly && fields.some(k => k === 'guestGuide' || k === 'customGuide')) || fields.some(k => view.incompatibleLists?.includes(k as 'amenities' | 'houseRules' | 'checkoutChecklist'))) throw new DraftTemplateInvalid();
    return { content, current: view as unknown as Record<string, unknown> };
  };
  const fail = (res: express.Response, e: unknown) => res.status(e instanceof DraftTemplateNotFound ? 404 : e instanceof DraftTemplateConflict || e instanceof DesignerImageInvalid ? 409 : e instanceof DraftTemplateInvalid || e instanceof InvalidDesignerPatch || e instanceof InvalidDraftVisual ? 400 : 503).json({ error: 'Draft unavailable' });
  router.use((_, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  const json: express.RequestHandler = (req, res, next) => {
    if (!identity(req)) { res.status(401).end(); return; }
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) { res.status(400).end(); return; }
    express.json({ limit: '768kb', strict: true })(req, res, err => { if (err) { res.status(400).end(); return; } next(); });
  };
  router.get('/published-scenes', (req, res) => {
    const db = getDb();
    try { db.exec('BEGIN'); try {
      const user = identity(req); if (!user) { db.exec('ROLLBACK'); res.status(401).end(); return; }
      const enabled = Boolean(db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='designer_published_scenes'").get());
      const scenes = enabled ? readPublishedScenes(db, user.propertyId) : {};
      db.exec('COMMIT'); res.json({ enabled, scenes });
    } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; } } catch (e) { fail(res, e); }
  });
  router.get('/drafts', (req, res) => {
    const db = getDb();
    try {
      db.exec('BEGIN');
      try { const user = identity(req); if (!user) { db.exec('ROLLBACK'); res.status(401).end(); return; }
        const drafts = listDesignerDrafts(db, user.propertyId); db.exec('COMMIT'); res.json({ drafts });
      } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; }
    } catch (e) { fail(res, e); }
  });
  router.post('/drafts', json, (req, res) => {
    if (!exact(req.body, ['name', 'content'])) { res.status(400).end(); return; }
    const db = getDb();
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        const user = identity(req); if (!user) { db.exec('ROLLBACK'); res.status(401).end(); return; }
        const { content, current } = snapshot(user.propertyId, req.body.content);
        const baseline = Object.fromEntries(Object.keys(content).map(key => [key, current[key]]));
        const draft = createDesignerDraft(db, user.propertyId, req.body.name, content, baseline);
        logAudit({ actor: user.id, action: 'DESIGNER_DRAFT_CREATED', propertyId: user.propertyId });
        db.exec('COMMIT'); res.status(201).json(draft);
      } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; }
    } catch (e) { fail(res, e); }
  });
  router.put('/drafts/:id', json, (req, res) => {
    const id = req.params.id; if (typeof id !== 'string') { res.status(400).end(); return; }
    if (!exact(req.body, ['name', 'content', 'revision']) || typeof req.body.revision !== 'number') { res.status(400).end(); return; }
    const db = getDb();
    try { db.exec('BEGIN IMMEDIATE'); try {
      const user = identity(req); if (!user) { db.exec('ROLLBACK'); res.status(401).end(); return; }
      const { content, current } = snapshot(user.propertyId, req.body.content);
      const draft = updateDesignerDraft(db, user.propertyId, id, req.body.revision, req.body.name, content, current);
      logAudit({ actor: user.id, action: 'DESIGNER_DRAFT_UPDATED', propertyId: user.propertyId }); db.exec('COMMIT'); res.json(draft);
    } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; } } catch (e) { fail(res, e); }
  });
  router.put('/drafts/:id/visual', json, (req, res) => {
    const id = req.params.id; if (typeof id !== 'string') { res.status(400).end(); return; }
    if ((!exact(req.body, ['visual', 'revision']) && !exact(req.body, ['visual', 'revision', 'expectedScenes'])) || typeof req.body.revision !== 'number') { res.status(400).end(); return; }
    const db = getDb();
    try { db.exec('BEGIN IMMEDIATE'); try {
      const user = identity(req); if (!user) { db.exec('ROLLBACK'); res.status(401).end(); return; }
      const visual = parseDraftVisual(req.body.visual); validateDraftVisualResources(user.propertyId, visual);
      const currentFonts = Object.keys(visual.fonts).length ? readDesignerFontsInTransaction(user.id, user.propertyId) : undefined;
      const currentImages: DesignerImageBaseline = {};
      for (const target of ['logo', 'welcome', 'checkout', 'ornament'] as const) if (Object.hasOwn(visual.images, target)) currentImages[target] = readDesignerImageSelectionInTransaction(user.id, user.propertyId, target);
      const hasSceneStorage = Boolean(db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='designer_published_scenes'").get());
      const currentScenes = hasSceneStorage ? readPublishedScenes(db, user.propertyId) : undefined;
      if (Object.hasOwn(req.body, 'expectedScenes')) {
        if (!currentScenes) throw new DraftTemplateConflict();
        let expected: ReturnType<typeof parseSceneChanges>;
        try { expected = parseSceneChanges(req.body.expectedScenes); } catch { throw new DraftTemplateInvalid(); }
        if (!isDeepStrictEqual(Object.keys(expected).sort(), Object.keys(visual.scenes).sort()) ||
            Object.entries(expected).some(([key, value]) => !isDeepStrictEqual(currentScenes[key as keyof typeof currentScenes] ?? null, value))) throw new DraftTemplateConflict();
      }
      const draft = updateDesignerDraftVisual(db, user.propertyId, id, req.body.revision, visual, currentFonts, parseDesignerImageBaseline(currentImages), currentScenes);
      logAudit({ actor: user.id, action: 'DESIGNER_DRAFT_VISUAL_UPDATED', propertyId: user.propertyId }); db.exec('COMMIT'); res.json(draft);
    } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; } } catch (e) { fail(res, e); }
  });
  router.post('/drafts/:id/submit', json, (req, res) => {
    const id = req.params.id; if (typeof id !== 'string') { res.status(400).end(); return; }
    if (!exact(req.body, ['revision']) || typeof req.body.revision !== 'number') { res.status(400).end(); return; }
    const db = getDb();
    try { db.exec('BEGIN IMMEDIATE'); try {
      const user = identity(req); if (!user) { db.exec('ROLLBACK'); res.status(401).end(); return; }
      const draft = submitDesignerDraft(db, user.propertyId, id, req.body.revision);
      validateDraftVisualResources(user.propertyId, draft.visual);
      logAudit({ actor: user.id, action: 'DESIGNER_DRAFT_SUBMITTED', propertyId: user.propertyId }); db.exec('COMMIT'); res.json(draft);
    } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; } } catch (e) { fail(res, e); }
  });
  router.delete('/drafts/:id', json, (req, res) => {
    const id = req.params.id; if (typeof id !== 'string') { res.status(400).end(); return; }
    if (!exact(req.body, ['revision']) || typeof req.body.revision !== 'number') { res.status(400).end(); return; }
    const db = getDb();
    try { db.exec('BEGIN IMMEDIATE'); try {
      const user = identity(req); if (!user) { db.exec('ROLLBACK'); res.status(401).end(); return; }
      deleteDesignerDraft(db, user.propertyId, id, req.body.revision);
      logAudit({ actor: user.id, action: 'DESIGNER_DRAFT_DELETED', propertyId: user.propertyId }); db.exec('COMMIT'); res.json({ ok: true });
    } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; } } catch (e) { fail(res, e); }
  });
  return router;
}
