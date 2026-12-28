import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { Property } from '../server/types.js';
import { compatibleDesignerList, type DesignerListField } from '../server/designerView.js';
import { designerListStorageSafe } from '../server/designerListStorage.js';
import { inspectDesignerSchemaSnapshot } from './designer-schema-preflight.js';

type Counts = Record<DesignerListField, number>;
type DiagnosticResult =
  | { ok: false; reason: 'invalid_arguments' | 'unsafe_file' | 'inspection_failed' | 'read_only_required' }
  | { ok: false; reason: 'schema'; schemaReason: string }
  | { ok: boolean; properties: number; incompatible: Counts };

/** Snapshot-only assessment, NOT a migration preflight or a live-server safety check.
 * No names, IDs, field values, SQL, paths or error messages are returned. */
export function inspectDesignerCopy(db: DatabaseSync, migrations: string): DiagnosticResult {
  try {
    if (!db.isTransaction || (db.prepare('PRAGMA query_only').get() as { query_only: number }).query_only !== 1) {
      return { ok: false, reason: 'read_only_required' };
    }
    const schema = inspectDesignerSchemaSnapshot(db, migrations);
    if (!schema.ok) return { ok: false, reason: 'schema', schemaReason: schema.reason };
    const incompatible: Counts = { guestGuide: 0, customGuide: 0, amenities: 0, houseRules: 0, checkoutChecklist: 0 };
    const properties = db.prepare('SELECT id, custom_guide_json FROM properties ORDER BY rowid').all() as Array<{ id: string; custom_guide_json: string | null }>;
    for (const row of properties) {
      const id = String(row.id);
      const localId = (value: unknown) => { const valueString = String(value); return valueString.startsWith(`${id}-`) ? valueString.slice(id.length + 1) : valueString; };
      // Limits avoid loading unbounded normalized lists. The parser rejects the sentinel extra row.
      const amenities = (db.prepare('SELECT id, icon, title, subtitle FROM amenities WHERE property_id = ? ORDER BY sort_order, rowid LIMIT 31').all(id) as Array<Record<string, unknown>>)
        .map(a => ({ id: localId(a.id), icon: String(a.icon), title: String(a.title ?? ''), subtitle: String(a.subtitle ?? '') }));
      const houseRules = (db.prepare('SELECT id, icon, label FROM house_rules WHERE property_id = ? ORDER BY sort_order, rowid LIMIT 31').all(id) as Array<Record<string, unknown>>)
        .map(h => ({ id: localId(h.id), icon: String(h.icon), label: String(h.label ?? '') }));
      const guestGuide = (db.prepare('SELECT id, category, title, description, highlight FROM guest_guide_content WHERE property_id = ? ORDER BY sort_order, rowid LIMIT 201').all(id) as Array<Record<string, unknown>>)
        .map(g => ({ id: localId(g.id), category: String(g.category), title: String(g.title ?? ''), description: String(g.description ?? ''), ...(g.highlight ? { highlight: String(g.highlight) } : {}) }));
      const checkoutChecklist = (db.prepare('SELECT label FROM checkout_checklist_items WHERE property_id = ? ORDER BY sort_order, rowid LIMIT 31').all(id) as Array<Record<string, unknown>>).map(item => String(item.label));
      let customGuide: unknown;
      try {
        const raw = String(row.custom_guide_json ?? '[]');
        customGuide = raw.length <= 1_200_000 ? JSON.parse(raw) : null;
      } catch { customGuide = null; }
      const property = { id, amenities, houseRules, guestGuide, checkoutChecklist, customGuide } as unknown as Property;
      for (const field of ['guestGuide', 'amenities', 'houseRules', 'checkoutChecklist'] as const) {
        if (!compatibleDesignerList(property[field], field) || !designerListStorageSafe(property, field, db)) incompatible[field]++;
      }
      if (!compatibleDesignerList(customGuide, 'customGuide')) incompatible.customGuide++;
    }
    return { ok: Object.values(incompatible).every(count => count === 0), properties: properties.length, incompatible };
  } catch { return { ok: false, reason: 'inspection_failed' }; }
}

/** Caller confirms this is a detached SQLite backup. Read-only flags cannot prove provenance. */
export function diagnoseDesignerCopy(filename: string, migrations: string): DiagnosticResult {
  let db: DatabaseSync | undefined;
  try {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, reason: 'unsafe_file' };
    for (const suffix of ['-wal', '-shm', '-journal']) {
      try { fs.lstatSync(filename + suffix); return { ok: false, reason: 'unsafe_file' }; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, reason: 'unsafe_file' }; }
    }
    db = new DatabaseSync(filename, { readOnly: true });
    db.exec('PRAGMA query_only = ON; PRAGMA foreign_keys = ON; BEGIN');
    const result = inspectDesignerCopy(db, migrations);
    db.exec('ROLLBACK');
    return result;
  } catch { return { ok: false, reason: 'inspection_failed' }; }
  finally { try { if (db?.isTransaction) db.exec('ROLLBACK'); db?.close(); } catch { /* Never print internal errors or data. */ } }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const result: DiagnosticResult = args.length === 2 && args[0] === '--isolated-copy'
    ? diagnoseDesignerCopy(args[1], path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../db/migrations'))
    : { ok: false, reason: 'invalid_arguments' };
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!result.ok) process.exitCode = 2;
}
