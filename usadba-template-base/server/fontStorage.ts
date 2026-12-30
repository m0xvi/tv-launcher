/** Storage foundation only: never expose this directly to untrusted input or without tenant authorization. */
import crypto from 'node:crypto';
import { ConflictError, getDb, NotFoundError, ValidationError } from './db.js';
import { MAX_FONT_OUTPUT_BYTES, type FontSanitizeResult } from './fontSanitizer/sanitize.js';
import { parsePublishedScenes } from './designerPublishedScenes.js';

export const MAX_FONTS_PER_PROPERTY = 3;
export const MAX_FONT_BYTES_PER_PROPERTY = 12 * 1024 * 1024;
type SanitizedFont = Extract<FontSanitizeResult, { ok: true }>;
export type StoredFontInfo = { id: string; propertyId: string; mime: SanitizedFont['mime']; size: number; createdAt: string };

/**
 * ONLY call with bytes obtained from the authenticated, isolated OTS worker.
 * Signatures below catch mistakes, not malicious fonts or a compromised worker.
 * A single conditional INSERT keeps the quota atomic even across SQLite connections.
 */
export function storeSanitizedFont(propertyId: string, font: SanitizedFont): StoredFontInfo {
  const data = font?.data;
  if (!font?.ok || !Buffer.isBuffer(data) || data.length < 12 || data.length > MAX_FONT_OUTPUT_BYTES ||
      !((font.mime === 'font/ttf' && data.subarray(0, 4).toString('hex') === '00010000') ||
        (font.mime === 'font/otf' && data.subarray(0, 4).toString('hex') === '4f54544f'))) {
    throw new ValidationError('Invalid sanitized font');
  }
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM properties WHERE id = ?').get(propertyId)) throw new NotFoundError('Property not found');
  const info: StoredFontInfo = { id: `font-${crypto.randomBytes(16).toString('hex')}`, propertyId, mime: font.mime, size: data.length, createdAt: new Date().toISOString() };
  const result = db.prepare(`
    INSERT INTO tv_fonts (id, property_id, mime_type, data, created_at)
    SELECT ?, ?, ?, ?, ?
    WHERE (SELECT COUNT(*) FROM tv_fonts WHERE property_id = ?) < ?
      AND (SELECT COALESCE(SUM(length(data)), 0) FROM tv_fonts WHERE property_id = ?) + ? <= ?
  `).run(info.id, propertyId, info.mime, data, info.createdAt, propertyId, MAX_FONTS_PER_PROPERTY, propertyId, data.length, MAX_FONT_BYTES_PER_PROPERTY);
  if (Number(result.changes) !== 1) throw new ConflictError('Font storage quota exceeded');
  return info;
}

/** Metadata only; font bytes are not included in property payloads. */
export function listPropertyFonts(propertyId: string): StoredFontInfo[] {
  const rows = getDb().prepare('SELECT id, property_id, mime_type, length(data) AS size, created_at FROM tv_fonts WHERE property_id = ? ORDER BY created_at, id').all(propertyId) as Array<{ id: string; property_id: string; mime_type: SanitizedFont['mime']; size: number; created_at: string }>;
  return rows.map(row => ({ id: row.id, propertyId: row.property_id, mime: row.mime_type, size: Number(row.size), createdAt: row.created_at }));
}

/** Requires property scope even when the caller already knows a font ID. */
export function getPropertyFont(propertyId: string, id: string): (StoredFontInfo & { data: Buffer }) | null {
  const row = getDb().prepare('SELECT id, property_id, mime_type, data, created_at FROM tv_fonts WHERE property_id = ? AND id = ?').get(propertyId, id) as { id: string; property_id: string; mime_type: SanitizedFont['mime']; data: Uint8Array; created_at: string } | undefined;
  if (!row) return null;
  return { id: row.id, propertyId: row.property_id, mime: row.mime_type, size: row.data.byteLength, createdAt: row.created_at, data: Buffer.from(row.data) };
}

/** Delete only an unused font belonging to this active property. The check and deletion are atomic. */
export function deleteUnusedPropertyFont(propertyId: string, id: string): boolean {
  const db = getDb();
  const ownTransaction = !db.isTransaction;
  if (ownTransaction) db.exec('BEGIN IMMEDIATE');
  try {
    const deleted = deleteUnusedPropertyFontInTransaction(propertyId, id);
    if (ownTransaction) db.exec('COMMIT');
    return deleted;
  } catch (error) {
    if (ownTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
function deleteUnusedPropertyFontInTransaction(propertyId: string, id: string): boolean {
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM tv_fonts WHERE property_id = ? AND id = ?').get(propertyId, id)) return false;
  // Validate the published scene snapshot and compare it again in the DELETE.
  // This also protects standalone callers that do not already hold a write lock.
  const hasScenes = Boolean(db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='designer_published_scenes'").get());
  let snapshot: string | null = null;
  if (hasScenes) {
    const row = db.prepare('SELECT scenes_json FROM designer_published_scenes WHERE property_id=?').get(propertyId) as {scenes_json: string} | undefined;
    snapshot = row?.scenes_json ?? null;
    if (snapshot !== null) {
      try {
        const scenes = parsePublishedScenes(JSON.parse(snapshot));
        if (Object.values(scenes).some(scene => scene?.elements.some(element => element.fontId === id))) throw new ConflictError('Font is in use');
      } catch (error) {
        if (error instanceof ConflictError) throw error;
        throw new ConflictError('Published scenes are invalid');
      }
    }
  }
  const result = db.prepare(`
    DELETE FROM tv_fonts
    WHERE property_id = ? AND id = ? AND EXISTS (
      SELECT 1 FROM properties p WHERE p.id = ? AND p.archived_at IS NULL
      AND CASE WHEN p.tv_appearance_json IS NULL THEN 1
        WHEN json_valid(p.tv_appearance_json) = 0 THEN 0
        WHEN json_extract(p.tv_appearance_json, '$.customFonts.body') = ?
          OR json_extract(p.tv_appearance_json, '$.customFonts.display') = ? THEN 0
        ELSE 1 END
    )
    ${hasScenes ? 'AND (SELECT scenes_json FROM designer_published_scenes WHERE property_id = ?) IS ?' : ''}
  `).run(...(hasScenes ? [propertyId, id, propertyId, id, id, propertyId, snapshot] : [propertyId, id, propertyId, id, id]));
  if (Number(result.changes) === 1) return true;
  if (!db.prepare('SELECT 1 FROM tv_fonts WHERE property_id = ? AND id = ?').get(propertyId, id)) return false;
  throw new ConflictError('Font is in use or property is archived');
}
