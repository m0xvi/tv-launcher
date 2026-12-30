import { isDeepStrictEqual } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { parseDesignerScene, type DesignerScene } from './designerScene.js';

/** Candidate storage; migration and TV delivery must be wired before publication is enabled. */
export const DESIGNER_PUBLISHED_SCENES_SCHEMA = `CREATE TABLE designer_published_scenes (
  property_id TEXT PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  scenes_json TEXT NOT NULL
);`;
export const DESIGNER_SCENE_SCREENS = ['home', 'story', 'guide', 'guide-detail', 'apps'] as const;
export type DesignerSceneScreen = typeof DESIGNER_SCENE_SCREENS[number];
export type PublishedScenes = Partial<Record<DesignerSceneScreen, DesignerScene>>;
export type SceneChanges = Partial<Record<DesignerSceneScreen, DesignerScene | null>>;
export class PublishedScenesInvalid extends Error {}
export class PublishedScenesConflict extends Error {}

function parseMap(value: unknown, allowNull: boolean): SceneChanges {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new PublishedScenesInvalid();
  const result: SceneChanges = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !DESIGNER_SCENE_SCREENS.includes(key as DesignerSceneScreen)) throw new PublishedScenesInvalid();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) throw new PublishedScenesInvalid();
    try {
      result[key as DesignerSceneScreen] = descriptor.value === null && allowNull ? null : parseDesignerScene(descriptor.value);
    } catch { throw new PublishedScenesInvalid(); }
  }
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 256 * 1024) throw new PublishedScenesInvalid();
  return result;
}

/** Parse server-captured baselines or proposed per-screen changes, including removals. */
export function parseSceneChanges(value: unknown): SceneChanges { return parseMap(value, true); }
export function parsePublishedScenes(value: unknown): PublishedScenes { return parseMap(value, false) as PublishedScenes; }

/** Requires an already authorized property. Corrupt persisted data fails closed. */
export function readPublishedScenes(db: DatabaseSync, propertyId: string): PublishedScenes {
  const row = db.prepare('SELECT scenes_json FROM designer_published_scenes WHERE property_id=?').get(propertyId) as { scenes_json: string } | undefined;
  if (!row) return {};
  try { return parsePublishedScenes(JSON.parse(row.scenes_json)); }
  catch { throw new PublishedScenesInvalid(); }
}

/** Optional storage may not yet be migrated. Invalid scenes authorize nothing. */
export function publishedSceneUsesFont(db: DatabaseSync, propertyId: string, fontId: string): boolean {
  try {
    if (!db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='designer_published_scenes'").get()) return false;
    return Object.values(readPublishedScenes(db, propertyId)).some(scene => scene?.elements.some(element => element.fontId === fontId));
  } catch { return false; }
}

/** The caller must hold a write transaction, authorize the property, and capture
 * baseline from trusted storage (never client input). Resource validation must
 * check ownership, existence, and suitability within that same transaction. */
export function applyPublishedSceneChanges(
  db: DatabaseSync, propertyId: string, changesInput: unknown, baselineInput: unknown,
  validateResources: (scenes: PublishedScenes) => void,
): PublishedScenes {
  if (!db.isTransaction) throw new Error('A write transaction is required');
  if (typeof validateResources !== 'function') throw new PublishedScenesInvalid();
  const changes = parseMap(changesInput, true);
  const baseline = parseMap(baselineInput, true);
  const keys = Object.keys(changes) as DesignerSceneScreen[];
  if (!isDeepStrictEqual([...keys].sort(), Object.keys(baseline).sort())) throw new PublishedScenesInvalid();
  const current = readPublishedScenes(db, propertyId);
  if (keys.some(key => !isDeepStrictEqual(current[key] ?? null, baseline[key]))) throw new PublishedScenesConflict();
  const next: PublishedScenes = { ...current };
  for (const key of keys) {
    const scene = changes[key];
    if (scene === null) delete next[key];
    else if (scene) next[key] = scene;
  }
  const checked = parseMap(next, false) as PublishedScenes;
  validateResources(checked);
  if (Object.keys(checked).length === 0) db.prepare('DELETE FROM designer_published_scenes WHERE property_id=?').run(propertyId);
  else db.prepare(`INSERT INTO designer_published_scenes (property_id, scenes_json) VALUES (?, ?)
    ON CONFLICT(property_id) DO UPDATE SET scenes_json=excluded.scenes_json`).run(propertyId, JSON.stringify(checked));
  return checked;
}
