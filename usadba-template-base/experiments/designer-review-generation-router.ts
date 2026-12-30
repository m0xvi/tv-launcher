import express from 'express';
import { createDesignerDraftRouter } from './designer-draft-router.js';
import { createGenerationLabPolicy } from './designer-generation-router.js';
import { createLabLoginLimiter } from './designer-login-limiter.js';
import { createLabDesignerSessionRouter } from './designer-session-router.js';
import type { LabGenerationSource } from './designer-session-generation.js';

/** Isolated candidate composition for review-only testing. Not mounted in the
 * application. It deliberately does not expose live settings, resource upload,
 * font selection or any other mutating routes. Never mount the live-writing
 * generation router alongside it. */
export function createReviewGenerationRouter(source: LabGenerationSource, limiterClock?: () => number) {
  const policy = createGenerationLabPolicy(source); const router = express.Router();
  const draft = /^\/drafts\/[0-9a-z-]{1,80}$/;
  const submit = /^\/drafts\/[0-9a-z-]{1,80}\/submit$/;
  const visual = /^\/drafts\/[0-9a-z-]{1,80}\/visual$/;
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
    const path = req.path; const method = req.method;
    const allowed = (path === '/view' && method === 'GET') ||
      ((path === '/login' || path === '/logout') && method === 'POST') ||
      (path === '/drafts' && (method === 'GET' || method === 'POST')) ||
      (draft.test(path) && (method === 'PUT' || method === 'DELETE')) ||
      (submit.test(path) && method === 'POST') || (visual.test(path) && method === 'PUT');
    if (!allowed) { res.status(404).end(); return; }
    next();
  });
  router.post('/login', createLabLoginLimiter(limiterClock));
  router.use(createDesignerDraftRouter(policy.verify));
  // No onCommitted callback: even if the guard changes accidentally, this
  // legacy handler cannot write /view through its documented path.
  router.use(createLabDesignerSessionRouter(undefined, policy));
  return router;
}
