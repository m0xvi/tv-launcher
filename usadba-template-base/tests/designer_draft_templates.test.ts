import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { DESIGNER_DRAFT_SCHEMA, createDesignerDraft, updateDesignerDraft, submitDesignerDraft, deleteDesignerDraft, listDesignerDrafts, DraftTemplateConflict, DraftTemplateNotFound, DraftTemplateInvalid } from '../server/designerDraftTemplates';

test('drafts are scoped, versioned and submitted without modifying live data', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE properties(id TEXT PRIMARY KEY, archived_at TEXT, name TEXT);');
  db.exec(DESIGNER_DRAFT_SCHEMA);
  db.exec("INSERT INTO properties VALUES ('a',NULL,'Live A'),('b',NULL,'Live B'),('archived','today','Archived')");
  const tx = <T,>(fn: () => T) => { db.exec('BEGIN IMMEDIATE'); try { const x = fn(); db.exec('COMMIT'); return x; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  try {
    assert.throws(() => createDesignerDraft(db, 'a', 'Draft', { name: 'Draft' }));
    assert.throws(() => tx(() => createDesignerDraft(db, 'archived', 'Draft', { name: 'Draft' })), DraftTemplateInvalid);
    assert.throws(() => tx(() => createDesignerDraft(db, 'a', 'Draft', { wifiPassword: 'secret' })), DraftTemplateInvalid);
    const draft = tx(() => createDesignerDraft(db, 'a', 'Первый', { name: 'Новый отель' }));
    assert.equal(listDesignerDrafts(db, 'b').length, 0);
    assert.throws(() => tx(() => updateDesignerDraft(db, 'b', draft.id, 1, 'B', { name: 'B' })), DraftTemplateNotFound);
    const changed = tx(() => updateDesignerDraft(db, 'a', draft.id, 1, 'Второй', { name: 'Новый', subtitle: 'Текст' }));
    assert.equal(changed.revision, 2);
    assert.throws(() => tx(() => updateDesignerDraft(db, 'a', draft.id, 1, 'Устарел', { name: 'X' })), DraftTemplateConflict);
    const submitted = tx(() => submitDesignerDraft(db, 'a', draft.id, 2));
    assert.equal(submitted.status, 'submitted'); assert.equal(submitted.revision, 3);
    assert.throws(() => tx(() => updateDesignerDraft(db, 'a', draft.id, 3, 'X', { name: 'X' })), DraftTemplateConflict);
    assert.throws(() => tx(() => deleteDesignerDraft(db, 'a', draft.id, 3)), DraftTemplateConflict);
    assert.equal((db.prepare("SELECT name FROM properties WHERE id='a'").get() as { name: string }).name, 'Live A');
    const other = tx(() => createDesignerDraft(db, 'a', 'Удалить', { name: 'X' }));
    tx(() => deleteDesignerDraft(db, 'a', other.id, other.revision));
    assert.equal(listDesignerDrafts(db, 'a').length, 1);
  } finally { db.close(); }
});
