import { getDb } from './db.js';
import type { Property } from './types.js';
import { projectDesignerView, type DesignerOtherListField } from './designerView.js';

type NormalizedListField = DesignerOtherListField | 'guestGuide';
const TABLES: Record<NormalizedListField, { table: string; columns: string[] }> = {
  guestGuide: { table: 'guest_guide_content', columns: ['id', 'property_id', 'category', 'title', 'description', 'highlight', 'sort_order'] },
  amenities: { table: 'amenities', columns: ['id', 'property_id', 'icon', 'title', 'subtitle', 'sort_order'] },
  houseRules: { table: 'house_rules', columns: ['id', 'property_id', 'icon', 'label', 'sort_order'] },
  checkoutChecklist: { table: 'checkout_checklist_items', columns: ['id', 'property_id', 'label', 'sort_order'] },
};

/** Recognize only rows the experimental writer can round-trip without loss.
 * Unknown columns, including generated columns, and direct table triggers block writes. */
export function designerListStorageSafe(property: Property, field: NormalizedListField): boolean {
  const db = getDb(); const { table, columns: expected } = TABLES[field];
  const columns = db.prepare(`PRAGMA table_xinfo(${table})`).all() as Array<{ name: string; hidden: number }>;
  if (columns.length !== expected.length || columns.some(column => column.hidden !== 0) || expected.some(name => !columns.some(column => column.name === name))) return false;
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = ? LIMIT 1").get(table)) return false;
  // Replacing a list deletes rows; unknown incoming foreign keys might cascade.
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as Array<{ name: string }>;
  for (const { name } of tables) {
    const quoted = `"${name.replaceAll('"', '""')}"`;
    const references = db.prepare(`PRAGMA foreign_key_list(${quoted})`).all() as Array<{ table: string }>;
    if (references.some(reference => reference.table.toLowerCase() === table.toLowerCase())) return false;
  }
  const rows = db.prepare(`SELECT ${expected.join(', ')} FROM ${table} WHERE property_id = ? ORDER BY sort_order, rowid`).all(property.id) as Array<Record<string, unknown>>;
  const values = property[field];
  if (rows.length !== values.length) return false;
  return rows.every((row, index) => {
    if (row.property_id !== property.id || row.sort_order !== index) return false;
    if (field === 'checkoutChecklist') return row.id === `${property.id}-cl-${index}` && row.label === property.checkoutChecklist[index];
    if (field === 'guestGuide') {
      const item = property.guestGuide[index];
      return row.id === `${property.id}-${item.id}` && row.category === item.category && row.title === item.title &&
        row.description === item.description && row.highlight === (item.highlight ?? null);
    }
    if (field === 'amenities') {
      const item = property.amenities[index];
      return row.id === `${property.id}-${item.id}` && row.icon === item.icon && row.title === item.title && row.subtitle === item.subtitle;
    }
    const item = property.houseRules[index];
    return row.id === `${property.id}-${item.id}` && row.icon === item.icon && row.label === item.label;
  });
}
export function designerGuideStorageSafe(property: Property): boolean { return designerListStorageSafe(property, 'guestGuide'); }
export function projectStoredDesignerView(property: Property) {
  const view = projectDesignerView(property);
  const incompatibleLists = new Set<DesignerOtherListField>(view.incompatibleLists ?? []);
  for (const field of ['amenities', 'houseRules', 'checkoutChecklist'] as const) {
    if (!designerListStorageSafe(property, field)) incompatibleLists.add(field);
  }
  return {
    ...view,
    ...(designerGuideStorageSafe(property) ? {} : { guestGuide: [], guideReadOnly: true as const }),
    ...(incompatibleLists.size ? { incompatibleLists: [...incompatibleLists] } : {}),
    ...(incompatibleLists.has('amenities') ? { amenities: [] } : {}),
    ...(incompatibleLists.has('houseRules') ? { houseRules: [] } : {}),
    ...(incompatibleLists.has('checkoutChecklist') ? { checkoutChecklist: [] } : {}),
  };
}
