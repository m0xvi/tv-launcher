import { getDb } from './db.js';
import { readPublishedScenes, type PublishedScenes } from './designerPublishedScenes.js';
import { validateDraftVisualResources } from './designerDraftVisual.js';

/** Caller must authorize room access. Unavailable, malformed, or unsafe scene
 * data is omitted so it cannot break the ordinary TV payload. */
export function getTvPublishedScenes(propertyId: string): PublishedScenes | undefined {
  try {
    const db = getDb();
    if (!db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='designer_published_scenes'").get()) return undefined;
    const scenes = readPublishedScenes(db, propertyId);
    if (!Object.keys(scenes).length) return undefined;
    validateDraftVisualResources(propertyId, { scenes, fonts: {}, images: {} });
    return scenes;
  } catch { return undefined; }
}
