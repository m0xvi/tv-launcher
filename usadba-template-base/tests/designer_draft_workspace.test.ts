import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDraftWorkspace, reduceDraftWorkspace, draftPreviewView } from '../src/lib/designerDraftWorkspace';
import type { DesignerPreviewView } from '../src/lib/designerSamplePreview';

const view: DesignerPreviewView = { id: 'a', name: 'Отель', subtitle: '', locationLabel: '', logoText: '', accentColor: '#123456', fontTheme: 'heritage', tvAppearance: null, defaultWelcomeNote: '', farewellMessage: '', checkoutChecklist: [], amenities: [], houseRules: [], guestGuide: [], customGuide: [], showWeather: true, showAmenities: true, showHouseRules: true };
test('shared candidate draft preserves changes and assets across sections without changing baseline', () => {
  const original = createDraftWorkspace(view);
  const text = reduceDraftWorkspace(original, { type: 'patch', patch: { name: 'Новый отель' } });
  const font = reduceDraftWorkspace(text, { type: 'font', slot: 'body', id: 'font-0123456789abcdef0123456789abcdef' });
  const image = reduceDraftWorkspace(font, { type: 'image', target: 'welcome', id: 'med-a-b' });
  const scene = reduceDraftWorkspace(image, { type: 'scene', screen: 'home', scene: { version: 1, elements: [] } });
  const theme = reduceDraftWorkspace(scene, { type: 'patch', patch: { fontTheme: 'modern' } });
  assert.equal(draftPreviewView(theme).name, 'Новый отель'); assert.equal(draftPreviewView(theme).fontTheme, 'modern');
  assert.equal(theme.fontSelections.body, 'font-0123456789abcdef0123456789abcdef'); assert.equal(theme.imageSelections.welcome, 'med-a-b');
  assert.deepEqual(theme.scenes.home, { version: 1, elements: [] }); assert.equal(original.base.name, 'Отель'); assert.equal(original.changes, null);
  assert.throws(() => reduceDraftWorkspace(theme, { type: 'patch', patch: { wifiPassword: 'private' } }));
  assert.throws(() => reduceDraftWorkspace(theme, { type: 'font', slot: 'body', id: 'other' }));
  assert.throws(() => reduceDraftWorkspace(theme, { type: 'image', target: 'logo', id: 'https://bad' }));
  const reset = reduceDraftWorkspace(theme, { type: 'reset', view: { ...view, id: 'b', name: 'Другой отель' } });
  assert.equal(draftPreviewView(reset).name, 'Другой отель'); assert.equal(reset.fontSelections.body, null); assert.deepEqual(reset.scenes, {});
});
