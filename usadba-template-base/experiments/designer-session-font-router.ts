import express from 'express';
import { getDb, logAudit } from '../server/db.js';
import { deleteUnusedPropertyFont, getPropertyFont, listPropertyFonts, storeSanitizedFont } from '../server/fontStorage.js';
import { fontWorkerConfigured, requestSanitizedFont } from '../server/fontSanitizer/client.js';
import { MAX_FONT_INPUT_BYTES } from '../server/fontSanitizer/sanitize.js';
import { DesignerFontConflict, DesignerFontDenied, DesignerFontInvalid, readDesignerFontsInTransaction, selectDesignerFontInTransaction } from '../server/designerFontSelection.js';
import { parseDesignerFontName } from '../server/designerFontNames.js';
import { findDesignerFont } from '../server/designerResources.js';
import type { LabSessionPolicy } from './designer-session-router.js';

/** Font endpoints authenticate the current session and never accept a hotel ID from the client. */
export function createDesignerSessionFontRouter(verify: LabSessionPolicy['verify'], onCommitted: (propertyId: string) => Promise<void>) {
  const router = express.Router();
  let uploading = false;
  const who = (req: express.Request) => {
    const header = req.headers.authorization || '';
    return verify(getDb(), header.startsWith('Bearer ') ? header.slice(7).trim() : '');
  };
  router.use('/fonts', (_, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  router.get('/fonts', (req, res) => {
    const db = getDb();
    try {
      db.exec('BEGIN');
      try {
        const user = who(req); if (!user) throw new DesignerFontDenied();
        const selection = readDesignerFontsInTransaction(user.id, user.propertyId);
        const fonts = listPropertyFonts(user.propertyId).map(({ id, mime, size }) => {
          const row = db.prepare('SELECT display_name FROM designer_font_names WHERE font_id = ?').get(id) as { display_name: string } | undefined;
          return { id, mime, size, name: row?.display_name ?? null };
        });
        db.exec('COMMIT'); res.json({ fonts, selection, uploadConfigured: fontWorkerConfigured() });
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    } catch (error) { res.status(error instanceof DesignerFontDenied ? 401 : 503).json({ error: 'Fonts unavailable' }); }
  });
  router.get('/fonts/:id', (req, res) => {
    const user = who(req); if (!user) { res.status(401).json({ error: 'Designer access required' }); return; }
    if (!/^font-[0-9a-f]{32}$/.test(req.params.id)) { res.status(404).end(); return; }
    const font = getPropertyFont(user.propertyId, req.params.id);
    if (!font) { res.status(404).end(); return; }
    res.setHeader('Content-Type', font.mime); res.setHeader('Content-Length', font.size); res.end(font.data);
  });
  router.delete('/fonts/:id', (req, res) => {
    const db = getDb();
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        const user = who(req); if (!user) throw new DesignerFontDenied();
        if (!/^font-[0-9a-f]{32}$/.test(req.params.id) || !deleteUnusedPropertyFont(user.propertyId, req.params.id)) throw new DesignerFontInvalid();
        logAudit({ actor: user.id, action: 'DESIGNER_FONT_DELETED', propertyId: user.propertyId });
        db.exec('COMMIT'); res.json({ ok: true });
      } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; }
    } catch (e) { res.status(e instanceof DesignerFontDenied ? 401 : e instanceof DesignerFontInvalid ? 404 : 409).json({ error: 'Font cannot be deleted' }); }
  });
  router.put('/fonts/:id/name', (req, res, next) => {
    if (!who(req)) { res.status(401).end(); return; }
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) { res.status(400).end(); return; }
    express.json({ limit: '4kb', strict: true })(req, res, error => error ? res.status(400).end() : next());
  }, (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'expected,name') { res.status(400).end(); return; }
    const name = parseDesignerFontName(body.name);
    if (!name || (body.expected !== null && parseDesignerFontName(body.expected) !== body.expected)) { res.status(400).end(); return; }
    const db = getDb();
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        const user = who(req); if (!user) throw new DesignerFontDenied();
        if (!findDesignerFont(user.propertyId, req.params.id)) throw new DesignerFontInvalid();
        const row = db.prepare('SELECT display_name FROM designer_font_names WHERE font_id = ?').get(req.params.id) as { display_name: string } | undefined;
        if ((row?.display_name ?? null) !== body.expected) throw new DesignerFontConflict();
        db.prepare('INSERT INTO designer_font_names (font_id, display_name) VALUES (?, ?) ON CONFLICT(font_id) DO UPDATE SET display_name=excluded.display_name').run(req.params.id, name);
        logAudit({ actor: user.id, action: 'DESIGNER_FONT_RENAMED', propertyId: user.propertyId });
        db.exec('COMMIT'); res.json({ name });
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    } catch (error) { res.status(error instanceof DesignerFontDenied ? 401 : error instanceof DesignerFontInvalid ? 404 : error instanceof DesignerFontConflict ? 409 : 503).json({ error: 'Font rename unavailable' }); }
  });
  router.post('/fonts', (req, res) => {
    const initial = who(req); if (!initial) { res.status(401).json({ error: 'Designer access required' }); return; }
    if (!fontWorkerConfigured()) { res.status(503).json({ error: 'Font upload not configured' }); return; }
    if (!req.is('application/octet-stream') || req.headers['content-encoding']) { res.status(415).end(); return; }
    if (uploading) { res.status(503).json({ error: 'Font upload busy' }); return; }
    uploading = true;
    const controller = new AbortController();
    const close = () => { if (!res.writableFinished) controller.abort(); };
    res.once('close', close);
    const timer = setTimeout(() => req.destroy(), 15000);
    express.raw({ type: 'application/octet-stream', limit: MAX_FONT_INPUT_BYTES, inflate: false })(req, res, async error => {
      clearTimeout(timer);
      try {
        if (error || !Buffer.isBuffer(req.body) || req.body.length < 12) { res.status(400).json({ error: 'Invalid font' }); return; }
        const result = await requestSanitizedFont(req.body, controller.signal);
        if (controller.signal.aborted) return;
        if (!result.ok) { res.status(result.reason === 'invalid' ? 400 : 503).json({ error: 'Font could not be processed' }); return; }
        const db = getDb(); db.exec('BEGIN IMMEDIATE');
        let font;
        try {
          const current = who(req);
          if (!current || current.id !== initial.id || current.propertyId !== initial.propertyId) throw new DesignerFontDenied();
          font = storeSanitizedFont(current.propertyId, result);
          logAudit({ actor: current.id, action: 'DESIGNER_FONT_UPLOADED', propertyId: current.propertyId });
          db.exec('COMMIT');
        } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; }
        res.status(201).json({ id: font.id, mime: font.mime, size: font.size });
      } catch (e) { if (!res.destroyed) res.status(e instanceof DesignerFontDenied ? 401 : 503).json({ error: 'Font upload unavailable' }); }
      finally { uploading = false; res.removeListener('close', close); }
    });
  });
  router.put('/fonts/selection', (req, res, next) => {
    if (!who(req)) { res.status(401).end(); return; }
    if (!req.is('application/json') || req.body !== undefined || Object.keys(req.query).length) { res.status(400).end(); return; }
    express.json({ limit: '4kb', strict: true })(req, res, error => error ? res.status(400).end() : next());
  }, async (req, res) => {
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'expected,id,slot') { res.status(400).end(); return; }
    const { slot, id, expected } = body as Record<string, unknown>;
    const db = getDb(); let propertyId: string; let selection;
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        const user = who(req); if (!user) throw new DesignerFontDenied();
        propertyId = user.propertyId;
        selection = selectDesignerFontInTransaction(user.id, user.propertyId, slot, id, expected);
        db.exec('COMMIT');
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    } catch (error) {
      res.status(error instanceof DesignerFontDenied ? 401 : error instanceof DesignerFontConflict ? 409 : error instanceof DesignerFontInvalid ? 400 : 503).json({ error: 'Font selection unavailable' }); return;
    }
    let liveUpdate = 'requested';
    try { await onCommitted(propertyId); } catch { liveUpdate = 'failed'; }
    const current = who(req);
    if (!current || current.propertyId !== propertyId) { res.status(401).end(); return; }
    res.json({ selection, liveUpdate });
  });
  return router;
}
