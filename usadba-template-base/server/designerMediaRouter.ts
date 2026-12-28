import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { designerRequestIdentity } from './designerIdentity.js';
import { createMediaAsset, getDb, logAudit, UPLOADS_DIR } from './db.js';
import { reencodeUploadedImage } from './images.js';
import { findDesignerImage } from './designerResources.js';
import { DesignerImageConflict, DesignerImageDenied, DesignerImageInvalid, DesignerImageLegacy, isImageTarget, readDesignerImageSelectionInTransaction, selectDesignerImageInTransaction } from './designerImageSelection.js';

/** Experimental router only; not mounted by createApp. Public hotel media, never guest-photo categories. */
const categoryFor = { logo: 'logo', background: 'background', ornament: 'other' } as const;
type Purpose = keyof typeof categoryFor;
const MAX_UPLOAD = 8 * 1024 * 1024;
const MAX_OUTPUT = 8 * 1024 * 1024;
const MAX_ASSETS = 100;
const MAX_TOTAL = 200 * 1024 * 1024;
const MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function sniff(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
function purpose(value: string): value is Purpose { return Object.hasOwn(categoryFor, value); }

export function createDesignerMediaRouter(encodeImage: typeof reencodeUploadedImage = reencodeUploadedImage, onCommitted?: (propertyId: string) => Promise<void>, identity: typeof designerRequestIdentity = designerRequestIdentity) {
  const router = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD, files: 1, fields: 0, parts: 1 } }).single('image');
  router.use((_, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  router.get('/selection/:target', (req, res) => {
    const who = identity(req); if (!who) { res.status(401).json({ error: 'Designer access required' }); return; }
    if (!isImageTarget(req.params.target)) { res.status(400).json({ error: 'Invalid image target' }); return; }
    try {
      const db = getDb(); if (db.isTransaction) throw new Error('Selection read must own its transaction');
      db.exec('BEGIN');
      let selection;
      try {
        const fresh = identity(req);
        if (!fresh || fresh.id !== who.id || fresh.propertyId !== who.propertyId) throw new DesignerImageDenied();
        selection = readDesignerImageSelectionInTransaction(who.id, who.propertyId, req.params.target);
        db.exec('COMMIT');
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
      res.json({ selection });
    } catch (error) { res.status(error instanceof DesignerImageDenied ? 401 : 500).json({ error: 'Selection unavailable' }); }
  });
  router.put('/selection/:target', async (req, res) => {
    const who = identity(req); if (!who) { res.status(401).json({ error: 'Designer access required' }); return; }
    if (!isImageTarget(req.params.target)) { res.status(400).json({ error: 'Invalid image target' }); return; }
    if (!onCommitted) { res.status(503).json({ error: 'Update delivery unavailable' }); return; }
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype ||
        Object.keys(body).length !== 2 || !Object.hasOwn(body, 'assetId') || !Object.hasOwn(body, 'expected')) {
      res.status(400).json({ error: 'Invalid request' }); return;
    }
    const input = body as { assetId: unknown; expected: unknown };
    let selection;
    try {
      const db = getDb(); if (db.isTransaction) throw new Error('Selection must own its transaction');
      db.exec('BEGIN IMMEDIATE');
      try {
        const fresh = identity(req);
        if (!fresh || fresh.id !== who.id || fresh.propertyId !== who.propertyId) throw new DesignerImageDenied();
        selection = selectDesignerImageInTransaction(who.id, who.propertyId, req.params.target, input.assetId, input.expected);
        db.exec('COMMIT');
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    } catch (error) {
      const status = error instanceof DesignerImageDenied ? 401 : error instanceof DesignerImageInvalid ? 400
        : error instanceof DesignerImageConflict || error instanceof DesignerImageLegacy ? 409 : 500;
      res.status(status).json({ error: status === 409 ? 'Selection changed or requires administrator review' : 'Selection unavailable' }); return;
    }
    let liveUpdate: 'requested' | 'failed' = 'requested';
    try { await onCommitted(who.propertyId); } catch { liveUpdate = 'failed'; }
    const current = identity(req);
    if (!current || current.id !== who.id || current.propertyId !== who.propertyId) { res.status(401).json({ error: 'Designer access required' }); return; }
    res.json({ selection, liveUpdate });
  });
  router.get('/images/:purpose', (req, res) => {
    const who = identity(req); if (!who) { res.status(401).json({ error: 'Designer access required' }); return; }
    if (!purpose(req.params.purpose)) { res.status(400).json({ error: 'Invalid image purpose' }); return; }
    try {
      const db = getDb(); if (db.isTransaction) throw new Error('Media read must own its transaction');
      db.exec('BEGIN');
      let rows: Array<{ id: string; mime_type: string; size_bytes: number }>;
      try {
        const fresh = identity(req);
        if (!fresh || fresh.id !== who.id || fresh.propertyId !== who.propertyId) throw new DesignerImageDenied();
        rows = db.prepare(`SELECT id, mime_type, size_bytes FROM media_assets
          WHERE property_id = ? AND room_id IS NULL AND is_private = 0 AND deleted_at IS NULL AND category = ?
            AND mime_type IN ('image/jpeg','image/png','image/webp')
          ORDER BY created_at DESC, id DESC LIMIT 100`).all(who.propertyId, categoryFor[req.params.purpose]) as typeof rows;
        db.exec('COMMIT');
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
      res.json({ images: rows.map(row => ({ id: row.id, mime: row.mime_type, size: Number(row.size_bytes), url: `/api/media/${encodeURIComponent(row.id)}` })) });
    } catch (error) { res.status(error instanceof DesignerImageDenied ? 401 : 500).json({ error: 'Images unavailable' }); }
  });
  router.get('/images/:purpose/:assetId', (req, res) => {
    const who = identity(req); if (!who) { res.status(401).json({ error: 'Designer access required' }); return; }
    if (!purpose(req.params.purpose)) { res.status(400).json({ error: 'Invalid image purpose' }); return; }
    try {
      const db = getDb(); if (db.isTransaction) throw new Error('Media read must own its transaction');
      db.exec('BEGIN');
      let image;
      try {
        const fresh = identity(req);
        if (!fresh || fresh.id !== who.id || fresh.propertyId !== who.propertyId) throw new DesignerImageDenied();
        image = findDesignerImage(who.propertyId, req.params.assetId, req.params.purpose);
        db.exec('COMMIT');
      } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
      if (!image) { res.status(404).json({ error: 'Image unavailable' }); return; }
      res.json({ ...image, url: `/api/media/${encodeURIComponent(image.id)}` });
    } catch (error) { res.status(error instanceof DesignerImageDenied ? 401 : 500).json({ error: 'Image unavailable' }); }
  });
  router.post('/images/:purpose', (req, res) => {
    const who = identity(req); if (!who) { res.status(401).json({ error: 'Designer access required' }); return; }
    const use = req.params.purpose; if (!purpose(use)) { res.status(400).json({ error: 'Invalid image purpose' }); return; }
    if (!req.is('multipart/form-data')) { res.status(415).json({ error: 'Image upload required' }); return; }
    upload(req, res, async err => {
      if (err || !req.file || !MIMES.has(req.file.mimetype)) { res.status(400).json({ error: 'Invalid image' }); return; }
      const kind = sniff(req.file.buffer);
      if (!kind || kind !== req.file.mimetype) { res.status(400).json({ error: 'Invalid image' }); return; }
      const afterUpload = identity(req);
      if (res.destroyed || !afterUpload || afterUpload.id !== who.id || afterUpload.propertyId !== who.propertyId) {
        if (!res.destroyed) res.status(401).json({ error: 'Designer access required' }); return;
      }
      let temp: string | null = null; let output: string | null = null; let committed = false;
      try {
        // Random name and exclusive create; never trust the browser's filename.
        temp = path.join(UPLOADS_DIR, `.designer-${crypto.randomBytes(16).toString('hex')}.tmp`);
        fs.writeFileSync(temp, req.file.buffer, { flag: 'wx', mode: 0o600 });
        const result = await encodeImage(temp, kind);
        temp = null; // reencodeUploadedImage always removes its input.
        if (!result || result.sizeBytes > MAX_OUTPUT) { if (result) output = path.join(UPLOADS_DIR, result.filename); res.status(400).json({ error: 'Invalid image' }); return; }
        output = path.join(UPLOADS_DIR, result.filename);
        // Roles, scope and active property are rechecked after asynchronous decoding.
        const current = identity(req);
        if (res.destroyed || !current || current.id !== who.id || current.propertyId !== who.propertyId) {
          if (!res.destroyed) res.status(401).json({ error: 'Designer access required' }); return;
        }
        const db = getDb();
        if (db.isTransaction) throw new Error('Upload must own its transaction');
        db.exec('BEGIN IMMEDIATE');
        let asset;
        try {
          const fresh = identity(req);
          if (!fresh || fresh.id !== who.id || fresh.propertyId !== who.propertyId) throw new DesignerImageDenied();
          const totals = db.prepare(`SELECT count(*) AS n, coalesce(sum(size_bytes), 0) AS size FROM media_assets
            WHERE property_id = ? AND room_id IS NULL AND is_private = 0 AND deleted_at IS NULL
              AND category IN ('logo', 'background', 'other')`).get(who.propertyId) as { n: number; size: number };
          if (Number(totals.n) >= MAX_ASSETS || Number(totals.size) + result.sizeBytes > MAX_TOTAL) throw new Error('Quota reached');
          asset = createMediaAsset({ propertyId: who.propertyId, roomId: null, category: categoryFor[use], filename: result.filename, mimeType: result.mimeType, sizeBytes: result.sizeBytes, isPrivate: false });
          logAudit({ actor: who.id, action: 'DESIGNER_IMAGE_UPLOADED', propertyId: who.propertyId, details: JSON.stringify({ assetId: asset.id, purpose: use }) });
          db.exec('COMMIT'); committed = true;
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        res.status(201).json({ id: asset.id, mime: asset.mimeType, size: asset.sizeBytes, url: `/api/media/${encodeURIComponent(asset.id)}` });
      } catch (error) { if (!res.destroyed) res.status(error instanceof DesignerImageDenied ? 401 : 400).json({ error: error instanceof DesignerImageDenied ? 'Designer access required' : 'Upload failed' }); }
      finally {
        for (const file of [temp, committed ? null : output]) {
          if (!file) continue;
          try { fs.rmSync(file, { force: true }); }
          catch { console.error('[designer-media] Temporary image cleanup failed'); }
        }
      }
    });
  });
  return router;
}
