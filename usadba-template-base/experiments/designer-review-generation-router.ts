import express from 'express';
import { createDesignerDraftRouter } from './designer-draft-router.js';
import { createGenerationLabPolicy } from './designer-generation-router.js';
import { createLabLoginLimiter } from './designer-login-limiter.js';
import { createLabDesignerSessionRouter } from './designer-session-router.js';
import { createDesignerSessionFontRouter } from './designer-session-font-router.js';
import { createLabDesignerSessionMediaRouter } from './designer-session-media-router.js';
import type { LabGenerationSource } from './designer-session-generation.js';

/** Isolated candidate composition for review-only testing. Not mounted in the
 * application. Resource upload and font renaming only change asset libraries,
 * not live TV selections. Live settings, selection and deletion remain unavailable.
 * Never mount the live-writing generation router alongside it. */
export function createReviewGenerationRouter(source: LabGenerationSource, limiterClock?: () => number) {
  const policy = createGenerationLabPolicy(source); const router = express.Router();
  const draft = /^\/drafts\/[0-9a-z-]{1,80}$/;
  const submit = /^\/drafts\/[0-9a-z-]{1,80}\/submit$/;
  const visual = /^\/drafts\/[0-9a-z-]{1,80}\/visual$/;
  const font = /^\/fonts\/font-[0-9a-f]{32}$/;
  const fontName = /^\/fonts\/font-[0-9a-f]{32}\/name$/;
  const imageList = /^\/images\/(logo|background|ornament)$/;
  const imageDetail = /^\/images\/(logo|background|ornament)\/med-[a-z0-9]+-[a-z0-9]{1,8}$/;
  const imageSelection = /^\/selection\/(logo|welcome|checkout|ornament)$/;
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
    const path = req.path; const method = req.method;
    const allowed = ((path === '/view' || path === '/published-scenes') && method === 'GET') ||
      ((path === '/login' || path === '/logout') && method === 'POST') ||
      (path === '/drafts' && (method === 'GET' || method === 'POST')) ||
      (draft.test(path) && (method === 'PUT' || method === 'DELETE')) ||
      (submit.test(path) && method === 'POST') || (visual.test(path) && method === 'PUT') ||
      (path === '/fonts' && (method === 'GET' || method === 'POST')) ||
      (font.test(path) && method === 'GET') || (fontName.test(path) && method === 'PUT') ||
      (imageList.test(path) && (method === 'GET' || method === 'POST')) ||
      (imageDetail.test(path) && method === 'GET') || (imageSelection.test(path) && method === 'GET');
    if (!allowed) { res.status(404).end(); return; }
    next();
  });
  router.post('/login', createLabLoginLimiter(limiterClock));
  router.use(createDesignerDraftRouter(policy.verify));
  // The allowlist above excludes selection and deletion; the callback must never run.
  router.use(createDesignerSessionFontRouter(policy.verify, async () => { throw new Error('Live selection disabled'); }));
  router.use(createLabDesignerSessionMediaRouter(async () => { throw new Error('Live selection disabled'); }, undefined, policy.verify));
  // No onCommitted callback: even if the guard changes accidentally, this
  // legacy handler cannot write /view through its documented path.
  router.use(createLabDesignerSessionRouter(undefined, policy));
  return router;
}
