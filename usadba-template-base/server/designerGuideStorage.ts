import { getDb } from './db.js';
import type { Property } from './types.js';
import { projectDesignerView } from './designerView.js';

/** Strictly recognize the standard normalized table and rows before replacing it.
 * Any extra column or lossy historical representation requires manual review. */
export function designerGuideStorageSafe(property: Property): boolean {
  const db = getDb();
  const columns = db.prepare('PRAGMA table_info(guest_guide_content)').all() as Array<{ name: string }>;
  const expected = ['id', 'property_id', 'category', 'title', 'description', 'highlight', 'sort_order'];
  if (columns.length !== expected.length || expected.some(name => !columns.some(column => column.name === name))) return false;
  const rows = db.prepare('SELECT id, property_id, category, title, description, highlight, sort_order FROM guest_guide_content WHERE property_id = ? ORDER BY sort_order, rowid').all(property.id) as Array<Record<string, unknown>>;
  if (rows.length !== property.guestGuide.length) return false;
  return rows.every((row, index) => {
    const item = property.guestGuide[index];
    return row.id === `${property.id}-${item.id}` && row.property_id === property.id && row.category === item.category &&
      row.title === item.title && row.description === item.description && row.highlight === (item.highlight ?? null) && row.sort_order === index;
  });
}
export function projectStoredDesignerView(property: Property) {
  const view = projectDesignerView(property);
  return designerGuideStorageSafe(property) ? view : { ...view, guestGuide: [], guideReadOnly: true as const };
}
