import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { parseDesignerPatch } from './designerPatch.js';
import { parseDraftVisual, type DraftVisual } from './designerDraftVisual.js';
import { parseDesignerImageBaseline, type DesignerImageBaseline } from './designerImageSelection.js';
import { parseSceneChanges, type PublishedScenes, type SceneChanges, type DesignerSceneScreen } from './designerPublishedScenes.js';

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
export type DraftFontBaseline = DraftVisual['fonts'];
export type DraftTemplate = { id: string; propertyId: string; name: string; status: 'draft' | 'submitted' | 'approved' | 'rejected'; revision: number; content: ReturnType<typeof parseDesignerPatch>; baseline: ReturnType<typeof parseDesignerPatch>; visual: DraftVisual; fontBaseline?: DraftFontBaseline; imageBaseline?: DesignerImageBaseline; sceneBaseline?: SceneChanges; updatedAt: string };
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
// Older rows contain a bare visual object. New rows wrap it with a trusted,
// server-captured resource baselines; no client API accepts these baselines.
function storedVisual(row: Row): { visual: DraftVisual; fontBaseline: DraftFontBaseline; imageBaseline: DesignerImageBaseline; sceneBaseline?: SceneChanges } {
  const value: unknown = JSON.parse(row.visual_json);
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'visual')) {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort().join(',');
    if (keys !== 'fontBaseline,visual' && keys !== 'fontBaseline,imageBaseline,visual' && keys !== 'fontBaseline,imageBaseline,sceneBaseline,visual') throw new DraftTemplateInvalid();
    return { visual: parseDraftVisual(obj.visual), fontBaseline: parseDraftVisual({ scenes: {}, fonts: obj.fontBaseline, images: {} }).fonts, imageBaseline: parseDesignerImageBaseline(obj.imageBaseline ?? {}), ...(Object.hasOwn(obj, 'sceneBaseline') ? { sceneBaseline: parseSceneChanges(obj.sceneBaseline) } : {}) };
  }
  return { visual: parseDraftVisual(value), fontBaseline: {}, imageBaseline: {} };
}
function project(row: Row): DraftTemplate {
  const { visual, fontBaseline, imageBaseline, sceneBaseline } = storedVisual(row);
  return { id: row.id, propertyId: row.property_id, name: row.name, status: row.status, revision: row.revision, content: parseDesignerPatch(JSON.parse(row.content_json)), baseline: parseDesignerPatch(JSON.parse(row.baseline_json)), visual, fontBaseline, imageBaseline, ...(sceneBaseline ? { sceneBaseline } : {}), updatedAt: row.updated_at };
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
export function updateDesignerDraftVisual(db: DatabaseSync, propertyId: string, id: string, expectedRevision: number, visual: unknown, currentFonts?: DraftFontBaseline, currentImages?: DesignerImageBaseline, currentScenes?: PublishedScenes): DraftTemplate {
  ownTransaction(db, () => {});
  const parsed = parseDraftVisual(visual);
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision || row.status !== 'draft') throw new DraftTemplateConflict();
  const previous = storedVisual(row);
  const baseline: DraftFontBaseline = {};
  for (const slot of ['body', 'display'] as const) if (Object.hasOwn(parsed.fonts, slot)) {
    const original = Object.hasOwn(previous.fontBaseline, slot) ? previous.fontBaseline[slot] : currentFonts?.[slot];
    if (original === undefined) throw new DraftTemplateInvalid();
    baseline[slot] = original;
  }
  const checked = parseDraftVisual({ scenes: {}, fonts: baseline, images: {} }).fonts;
  const imageBaseline: DesignerImageBaseline = {};
  for (const target of ['logo', 'welcome', 'checkout', 'ornament'] as const) if (Object.hasOwn(parsed.images, target)) {
    const original = Object.hasOwn(previous.imageBaseline, target) ? previous.imageBaseline[target] : currentImages?.[target];
    if (!original) throw new DraftTemplateInvalid();
    imageBaseline[target] = original;
  }
  const checkedImages = parseDesignerImageBaseline(imageBaseline);
  // Capture each screen only on first addition; never replace it on resave.
  // Before the scene migration, keep the older wire format and publication blocked.
  if (previous.sceneBaseline && currentScenes === undefined) throw new DraftTemplateConflict();
  let sceneBaseline: SceneChanges | undefined;
  if (currentScenes !== undefined) {
    sceneBaseline = {};
    for (const key of Object.keys(parsed.scenes) as DesignerSceneScreen[]) {
      sceneBaseline[key] = previous.sceneBaseline && Object.hasOwn(previous.sceneBaseline, key) ? previous.sceneBaseline[key]! : currentScenes[key] ?? null;
    }
    sceneBaseline = parseSceneChanges(sceneBaseline);
  }
  db.prepare('UPDATE designer_draft_templates SET visual_json=?,revision=revision+1,updated_at=? WHERE id=? AND property_id=?').run(JSON.stringify({ visual: parsed, fontBaseline: checked, imageBaseline: checkedImages, ...(sceneBaseline ? { sceneBaseline } : {}) }), new Date().toISOString(), id, propertyId);
  return project(db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row);
}
export function submitDesignerDraft(db: DatabaseSync, propertyId: string, id: string, expectedRevision: number): DraftTemplate {
  ownTransaction(db, () => {});
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision || row.status !== 'draft') throw new DraftTemplateConflict();
  // Older visual drafts without a trusted font snapshot must be saved again.
  const draft = project(row);
  if (!isDeepStrictEqual(Object.keys(draft.visual.fonts).sort(), Object.keys(draft.fontBaseline ?? {}).sort()) || !isDeepStrictEqual(Object.keys(draft.visual.images).sort(), Object.keys(draft.imageBaseline ?? {}).sort())) throw new DraftTemplateConflict();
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
  applyFonts?: (fonts: DraftVisual['fonts'], baseline: DraftFontBaseline) => void,
  prepareImages?: (images: DraftVisual['images'], baseline: DesignerImageBaseline) => () => void,
  applyScenes?: (scenes: DraftVisual['scenes'], baseline: SceneChanges) => void,
): DraftTemplate {
  ownTransaction(db, () => {});
  const row = db.prepare('SELECT * FROM designer_draft_templates WHERE id=? AND property_id=?').get(id, propertyId) as Row | undefined;
  if (!row) throw new DraftTemplateNotFound();
  if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision || row.status !== 'submitted') throw new DraftTemplateConflict();
  const draft = project(row);
  const fontKeys = Object.keys(draft.visual.fonts).sort(); const imageKeys = Object.keys(draft.visual.images).sort();
  const sceneKeys = Object.keys(draft.visual.scenes).sort();
  if (!isDeepStrictEqual(fontKeys, Object.keys(draft.fontBaseline ?? {}).sort()) || (fontKeys.length > 0 && !applyFonts) ||
      !isDeepStrictEqual(imageKeys, Object.keys(draft.imageBaseline ?? {}).sort()) || (imageKeys.length > 0 && !prepareImages) ||
      !isDeepStrictEqual(sceneKeys, Object.keys(draft.sceneBaseline ?? {}).sort()) || (sceneKeys.length > 0 && !applyScenes)) throw new DraftTemplateConflict();
  const baseline = draft.baseline as Record<string, unknown>;
  const keys = Object.keys(draft.content).sort();
  if (!isDeepStrictEqual(keys, Object.keys(baseline).sort())) throw new DraftTemplateInvalid();
  const current = readCurrent();
  if (keys.some(key => !isDeepStrictEqual(current[key], baseline[key]))) throw new DraftTemplateConflict();
  const applyImages = imageKeys.length ? prepareImages!(draft.visual.images, draft.imageBaseline!) : undefined;
  apply(draft.content, draft.baseline);
  if (fontKeys.length) applyFonts!(draft.visual.fonts, draft.fontBaseline!);
  applyImages?.();
  if (sceneKeys.length) applyScenes!(draft.visual.scenes, draft.sceneBaseline!);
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
