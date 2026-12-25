import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { addProperty, getPropertyById, resetDbConnection, updateProperty } from '../server/db';

test('appearance persists per hotel, rejects unsafe updates, and can reset to default', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-appearance-'));
  process.env.DB_PATH = path.join(tmp, 'db.sqlite');
  process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-test-password-not-used-by-hotel';
  try {
    const a = addProperty({ name: 'Hotel Alpha', type: 'hotel' });
    const b = addProperty({ name: 'Hotel Beta', type: 'hotel' });
    assert.equal(a.tvAppearance, null);
    const design = { version: 1 as const, elements: { guidePanel: { width: 85, height: 75 }, guideCard: { width: 80, height: 70 }, guideAppTile: { width: 90 }, guideCardTitle: { offsetX: 5, offsetY: 2 }, storyText: { offsetX: 3, offsetY: -2 }, heading: { x: 5, width: 55, fontSize: 42, offsetX: -3, offsetY: 2 }, ornaments: { width: 12, x: 0, y: 3 } }, ornamentStyle: 'simple' as const, fonts: { body: 'inter' as const, display: 'georgia' as const }, ornamentCorners: { 'bottom-left': { visible: false }, 'top-right': { width: 15, x: 0, y: 5 } } };
    assert.deepEqual(updateProperty(a.id, { tvAppearance: design })?.tvAppearance, design);
    assert.equal(getPropertyById(b.id)?.tvAppearance, null);
    assert.throws(() => updateProperty(a.id, { tvAppearance: { ...design, css: 'bad' } as never }));
    assert.deepEqual(getPropertyById(a.id)?.tvAppearance, design);
    assert.equal(updateProperty(a.id, { tvAppearance: null })?.tvAppearance, null);
  } finally {
    resetDbConnection();
    fs.rmSync(tmp, { recursive: true, force: true });
    delete process.env.DB_PATH;
    delete process.env.DEFAULT_ADMIN_PASSWORD;
  }
});
