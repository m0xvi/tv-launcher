import { getDb } from './db.js';

/**
 * Experimental resource lookup only. Not wired to a route and NOT authorization:
 * callers must separately check a live designer's exact property scope. Never use
 * this to issue URLs, stream files, upload, delete, or save references without
 * rechecking permissions and resource state at the point of use.
 */
export type DesignerImagePurpose = 'logo' | 'background' | 'ornament';
const IMAGE_CATEGORY: Record<DesignerImagePurpose, string> = {
  logo: 'logo', background: 'background', ornament: 'other',
};

/** Return minimal metadata only for an active hotel's public, room-independent raster image. */
export function findDesignerImage(propertyId: string, assetId: string, purpose: DesignerImagePurpose) {
  if (!propertyId || !Object.hasOwn(IMAGE_CATEGORY, purpose) || !/^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(assetId)) return null;
  const category = IMAGE_CATEGORY[purpose];
  const row = getDb().prepare(`
    SELECT m.id, m.mime_type, m.size_bytes
    FROM media_assets m JOIN properties p ON p.id = m.property_id
    WHERE p.id = ? AND p.archived_at IS NULL AND m.id = ?
      AND m.deleted_at IS NULL AND m.room_id IS NULL AND m.is_private = 0
      AND m.category = ? AND m.mime_type IN ('image/png', 'image/jpeg', 'image/webp')
  `).get(propertyId, assetId, category) as { id: string; mime_type: string; size_bytes: number } | undefined;
  return row ? { id: row.id, mime: row.mime_type, size: Number(row.size_bytes) } : null;
}

/** Return font metadata, not font bytes. This does not enable font uploading. */
export function findDesignerFont(propertyId: string, fontId: string) {
  if (!propertyId || !/^font-[0-9a-f]{32}$/.test(fontId)) return null;
  const row = getDb().prepare(`
    SELECT f.id, f.mime_type, length(f.data) AS size
    FROM tv_fonts f JOIN properties p ON p.id = f.property_id
    WHERE p.id = ? AND p.archived_at IS NULL AND f.id = ?
  `).get(propertyId, fontId) as { id: string; mime_type: string; size: number } | undefined;
  return row ? { id: row.id, mime: row.mime_type, size: Number(row.size) } : null;
}
