import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { parseDesignerPatch } from './designerPatch.js';
import { hasVisualChanges, parseDraftVisual, type DraftVisual } from './designerDraftVisual.js';

/**
 * Isolated storage foundation, not mounted in the application. The caller must
 * authenticate and authorize the actor for the property inside its transaction.
 * This module does not modify a property's live settings or notify televisions.
 */
export const DESIGNER_DRAFT_SCHEMA = `CREATE TABLE designer_draft_templates (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  status TEXT NOT NULL CHECK(status IN ('draft', 'submitted', 'approved', 'rejected')),
  revision INTEGER NOT NULL CHECK(revision > 0),
  content_json TEXT NOT NULL,
  baseline_json TEXT NOT NULL,
  visual_json TEXT NOT NULL DEFAULT '{"scenes":{},"fonts":{},"images":{}}',
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_designer_drafts_property ON designer_draft_templates(property_id);`;

export class DraftTemplateInvalid extends Error {}
export class DraftTemplateConflict extends Error {}
export class DraftTemplateNotFound extends Error {}
export type DraftTemplate = { id: string; propertyId: string; name: string; status: 'draft' | 'submitted' | 'approved' | 'rejected'; revision: number; content: ReturnType<typeof parseDesignerPatch>; baseline: ReturnType<typeof parseDesignerPatch>; visual: DraftVisual; updatedAt: string };
type Row = { id: string; property_id: string; name: string; status: 'draft' | 'submitted' | 'approved' | 'rejected'; revision: number; content_json: string; baseline_json: string; visual_json: string; updated_at: string };
function ownTransaction(db: DatabaseSync, f: () => void) {
  if (!db.isTransaction) throw new Error('Caller must hold a write transaction and authorize actor');
  f();
}
function validName(input: unknown): string {
  if (typeof input !== 'string') throw new DraftTemplateInvalid();
  const name = input.trim().normalize('NFC');
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) throw new DraftTemplateInvalid();
  return name;
}
function encode(input: unknown): string {
  try {
    const json = JSON.stringify(parseDesignerPatch(input));
    if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new Error();
    return json;
  } catch { throw new DraftTemplateInvalid(); }
}
function project(row: Row): DraftTemplate {
  return { id: row.id, propertyId: row.property_id, name: row.name, status: row.status, revision: row.revision, content: parseDesignerPatch(JSON.parse(row.content_json)), baseline: parseDesignerPatch(JSON.parse(row.baseline_json)), visual: parseDraftVisual(JSON.parse(row.visual_json)), updatedAt: row.updated_at };
}
export function listDesignerDrafts(db: DatabaseSync, propertyId: string): DraftTemplate[] {
  return (db.prepare('SELECT * FROM designer_draft_templates WHERE property_id=? ORDER BY updated_at DESC,id').all(propertyId) as Row[]).map(project);
}
export function createDesignerDraft(db: DatabaseSync, propertyId: string, name: unknown, content: unknown, baseline: unknown): DraftTemplate {
  ownTransaction(db, () => {});
  const label = validName(name), json = encode(content), original = encode(baseline), id = `draft-${randomUUID()}`, now = new Date().toISOString();
  if (!isDeepStrictEqual(Object.keys(JSON.parse(json)).sort(), Object.keys(JSON.parse(original)).sort())) throw new DraftTemplateInvalid();
  const result = db.prepare(`INSERT INTO designer_draft_templates (id,property_id,name,status,revision,content_json,baseline_json,updated_at)
    SELECT ?,?,?,'draft',1,?,?,? WHERE EXISTS (SELECT 1 FROM properties WHERE id=? AND archived_at IS NULL)
    AND (SELECT count(*) FROM designer_draft_templates WHERE property_id=?) < 50`).run(id, propertyId, label, json, original, now, propertyId, propertyId);
  if (Number(result.changes) !== 1) throw new DraftTemplateInvalid();
  return project(db.prepare('SELECT * FROM designer_draft_templates WHERE id=?').get(id) as Row);
}
export function updateDesignerDraft(db: DatabaseSync, propertyId: string, id: string, expectedRevision: number, name: unknown, content: unknown, current: Record<string, unknown>): DraftTemplate {
  ownTransaction(db, () => {});
  const label = validName(name), json = encode(content);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new DraftTemplateInvalid();
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (row.revision !== expectedRevision || row.status !== 'draft') throw new DraftTemplateConflict();
  // Retain original values for existing fields; capture added fields only from a
  // trusted server-side snapshot taken inside the caller's write transaction.
  const old = parseDesignerPatch(JSON.parse(row.baseline_json)) as Record<string, unknown>;
  const next = JSON.parse(json) as Record<string, unknown>;
  const baseline = Object.fromEntries(Object.keys(next).map(key => [key, Object.hasOwn(old, key) ? old[key] : current[key]]));
  const original = encode(baseline);
  if (!isDeepStrictEqual(Object.keys(next).sort(), Object.keys(JSON.parse(original)).sort())) throw new DraftTemplateInvalid();
  db.prepare('UPDATE designer_draft_templates SET name=?,content_json=?,baseline_json=?,revision=revision+1,updated_at=? WHERE id=? AND property_id=?').run(label, json, original, new Date().toISOString(), id, propertyId);
  return project(db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row);
}
/** Caller checks authorization and resource ownership inside this transaction. */
export function updateDesignerDraftVisual(db: DatabaseSync, propertyId: string, id: string, expectedRevision: number, visual: unknown): DraftTemplate {
  ownTransaction(db, () => {});
  const parsed = parseDraftVisual(visual);
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision || row.status !== 'draft') throw new DraftTemplateConflict();
  db.prepare('UPDATE designer_draft_templates SET visual_json=?,revision=revision+1,updated_at=? WHERE id=? AND property_id=?').run(JSON.stringify(parsed), new Date().toISOString(), id, propertyId);
  return project(db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row);
}
export function submitDesignerDraft(db: DatabaseSync, propertyId: string, id: string, expectedRevision: number): DraftTemplate {
  ownTransaction(db, () => {});
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision || row.status !== 'draft') throw new DraftTemplateConflict();
  // Revalidate stored data before it becomes an immutable proposal.
  project(row);
  db.prepare("UPDATE designer_draft_templates SET status='submitted',revision=revision+1,updated_at=? WHERE id=? AND property_id=?").run(new Date().toISOString(), id, propertyId);
  return project(db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row);
}
export function deleteDesignerDraft(db: DatabaseSync, propertyId: string, id: string, expectedRevision: number): void {
  ownTransaction(db, () => {});
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision || row.status !== 'draft') throw new DraftTemplateConflict();
  db.prepare('DELETE FROM designer_draft_templates WHERE id=? AND property_id=?').run(id, propertyId);
}

/** Caller must authorize the approving administrator and hold BEGIN IMMEDIATE.
 * readCurrent and apply must use the same database/transaction. Never broadcast
 * until the caller has committed. This is an internal foundation, not an API.
 * Baselines must come from a trusted server-side snapshot, never from the UI. */
export function approveDesignerDraft(
  db: DatabaseSync, propertyId: string, id: string, expectedRevision: number,
  readCurrent: () => Record<string, unknown>,
  apply: (patch: ReturnType<typeof parseDesignerPatch>, baseline: ReturnType<typeof parseDesignerPatch>) => void,
): DraftTemplate {
  ownTransaction(db, () => {});
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision || row.status !== 'submitted') throw new DraftTemplateConflict();
  const draft = project(row);
  // Do not approve visual data until TV rendering and atomic resource application exist.
  if (hasVisualChanges(draft.visual)) throw new DraftTemplateConflict();
  const baseline = draft.baseline as Record<string, unknown>;
  const keys = Object.keys(draft.content).sort();
  if (!isDeepStrictEqual(keys, Object.keys(baseline).sort())) throw new DraftTemplateInvalid();
  const current = readCurrent();
  if (keys.some(key => !isDeepStrictEqual(current[key], baseline[key]))) throw new DraftTemplateConflict();
  apply(draft.content, draft.baseline);
  db.prepare("UPDATE designer_draft_templates SET status='approved',revision=revision+1,updated_at=? WHERE id=? AND property_id=?").run(new Date().toISOString(), id, propertyId);
  return project(db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row);
}

/** Reject without touching the live property; the submitted revision remains immutable. */
export function rejectDesignerDraft(db: DatabaseSync, propertyId: string, id: string, expectedRevision: number): DraftTemplate {
  ownTransaction(db, () => {});
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision || row.status !== 'submitted') throw new DraftTemplateConflict();
  project(row);
  db.prepare("UPDATE designer_draft_templates SET status='rejected',revision=revision+1,updated_at=? WHERE id=? AND property_id=?").run(new Date().toISOString(), id, propertyId);
  return project(db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row);
}
