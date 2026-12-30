import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { applyPublishedSceneChanges, DESIGNER_PUBLISHED_SCENES_SCHEMA, PublishedScenesConflict, PublishedScenesInvalid, readPublishedScenes } from '../server/designerPublishedScenes';

const scene = (text: string) => ({ version: 1 as const, elements: [{ id: 'title', kind: 'text' as const, x: 0, y: 0, width: 20, height: 20, z: 1, visible: true, text }] });

test('published scene candidate is scoped, conflict checked, and transactionally applied', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE properties(id TEXT PRIMARY KEY); INSERT INTO properties VALUES ('a'),('b');");
    db.exec(DESIGNER_PUBLISHED_SCENES_SCHEMA);
    assert.throws(() => applyPublishedSceneChanges(db, 'a', {}, {}, () => {}));
    db.exec('BEGIN IMMEDIATE');
    const first = scene('first');
    applyPublishedSceneChanges(db, 'a', { home: first }, { home: null }, () => {});
    applyPublishedSceneChanges(db, 'b', { home: scene('other') }, { home: null }, () => {});
    db.exec('COMMIT');
    assert.deepEqual(readPublishedScenes(db, 'a'), { home: first });
    assert.deepEqual(readPublishedScenes(db, 'b'), { home: scene('other') });
    db.exec('BEGIN IMMEDIATE');
    assert.throws(() => applyPublishedSceneChanges(db, 'a', { home: scene('lost update') }, { home: null }, () => {}), PublishedScenesConflict);
    assert.throws(() => applyPublishedSceneChanges(db, 'a', { story: scene('new') }, {}, () => {}), PublishedScenesInvalid);
    assert.throws(() => applyPublishedSceneChanges(db, 'a', { story: scene('new') }, { story: null }, () => { throw new Error('missing resource'); }), /missing resource/);
    assert.deepEqual(readPublishedScenes(db, 'a'), { home: first });
    applyPublishedSceneChanges(db, 'a', { story: scene('new') }, { story: null }, () => {});
    db.exec('ROLLBACK');
    assert.deepEqual(readPublishedScenes(db, 'a'), { home: first });
    db.exec('BEGIN IMMEDIATE');
    applyPublishedSceneChanges(db, 'a', { home: null }, { home: first }, () => {});
    db.exec('COMMIT');
    assert.deepEqual(readPublishedScenes(db, 'a'), {});
    assert.deepEqual(readPublishedScenes(db, 'b'), { home: scene('other') });
    db.prepare('INSERT INTO designer_published_scenes VALUES (?, ?)').run('a', '{bad');
    assert.throws(() => readPublishedScenes(db, 'a'), PublishedScenesInvalid);
  } finally { db.close(); }
});
