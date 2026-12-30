import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { DESIGNER_DRAFT_SCHEMA, createDesignerDraft, updateDesignerDraft, submitDesignerDraft, deleteDesignerDraft, listDesignerDrafts, DraftTemplateConflict, DraftTemplateNotFound, DraftTemplateInvalid, approveDesignerDraft, rejectDesignerDraft } from '../server/designerDraftTemplates';

test('drafts are scoped, versioned and submitted without modifying live data', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE properties(id TEXT PRIMARY KEY, archived_at TEXT, name TEXT);');
  db.exec(DESIGNER_DRAFT_SCHEMA);
  db.exec("INSERT INTO properties VALUES ('a',NULL,'Live A'),('b',NULL,'Live B'),('archived','today','Archived')");
  const tx = <T,>(fn: () => T) => { db.exec('BEGIN IMMEDIATE'); try { const x = fn(); db.exec('COMMIT'); return x; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  try {
    assert.throws(() => createDesignerDraft(db, 'a', 'Draft', { name: 'Draft' }, { name: 'Live A' }));
    assert.throws(() => tx(() => createDesignerDraft(db, 'archived', 'Draft', { name: 'Draft' }, { name: 'Live A' })), DraftTemplateInvalid);
    assert.throws(() => tx(() => createDesignerDraft(db, 'a', 'Draft', { wifiPassword: 'secret' }, { wifiPassword: 'secret' })), DraftTemplateInvalid);
    const draft = tx(() => createDesignerDraft(db, 'a', 'Первый', { name: 'Новый отель' }, { name: 'Live A' }));
    assert.equal(listDesignerDrafts(db, 'b').length, 0);
    assert.throws(() => tx(() => updateDesignerDraft(db, 'b', draft.id, 1, 'B', { name: 'B' }, {name: 'Live B'})), DraftTemplateNotFound);
    const changed = tx(() => updateDesignerDraft(db, 'a', draft.id, 1, 'Второй', { name: 'Новый', subtitle: 'Текст' }, {name: 'Live A', subtitle: 'Текст'}));
    assert.equal(changed.revision, 2);
    assert.deepEqual(changed.baseline, { name: 'Live A', subtitle: 'Текст' });
    assert.throws(() => tx(() => updateDesignerDraft(db, 'a', draft.id, 1, 'Устарел', { name: 'X' }, {name: 'Live A'})), DraftTemplateConflict);
    const submitted = tx(() => submitDesignerDraft(db, 'a', draft.id, 2));
    assert.equal(submitted.status, 'submitted'); assert.equal(submitted.revision, 3);
    assert.throws(() => tx(() => updateDesignerDraft(db, 'a', draft.id, 3, 'X', { name: 'X' }, {name: 'Live A'})), DraftTemplateConflict);
    assert.throws(() => tx(() => deleteDesignerDraft(db, 'a', draft.id, 3)), DraftTemplateConflict);
    assert.equal((db.prepare("SELECT name FROM properties WHERE id='a'").get() as { name: string }).name, 'Live A');
    const other = tx(() => createDesignerDraft(db, 'a', 'Удалить', { name: 'X' }, { name: 'Live A' }));
    tx(() => deleteDesignerDraft(db, 'a', other.id, other.revision));
    assert.equal(listDesignerDrafts(db, 'a').length, 1);
    const live = () => ({ name: (db.prepare("SELECT name FROM properties WHERE id='a'").get() as {name: string}).name, subtitle: 'Текст' });
    const apply = (patch: { name?: string }) => { db.prepare("UPDATE properties SET name=? WHERE id='a'").run(patch.name!); };
    assert.throws(() => tx(() => approveDesignerDraft(db, 'b', draft.id, 3, live, apply)), DraftTemplateNotFound);
    assert.throws(() => tx(() => approveDesignerDraft(db, 'a', draft.id, 2, live, apply)), DraftTemplateConflict);
    db.prepare("UPDATE properties SET name='Changed externally' WHERE id='a'").run();
    assert.throws(() => tx(() => approveDesignerDraft(db, 'a', draft.id, 3, live, apply)), DraftTemplateConflict);
    db.prepare("UPDATE properties SET name='Live A' WHERE id='a'").run();
    assert.throws(() => tx(() => approveDesignerDraft(db, 'a', draft.id, 3, live, patch => { apply(patch); throw new Error('audit failure'); })));
    assert.equal(live().name, 'Live A'); assert.equal(listDesignerDrafts(db, 'a')[0].status, 'submitted');
    const approved = tx(() => approveDesignerDraft(db, 'a', draft.id, 3, live, apply));
    assert.equal(approved.status, 'approved'); assert.equal(live().name, 'Новый');
    assert.throws(() => tx(() => approveDesignerDraft(db, 'a', draft.id, 3, live, apply)), DraftTemplateConflict);
    const reject = tx(() => createDesignerDraft(db, 'a', 'Отклонить', { name: 'Bad' }, { name: 'Новый' }));
    const queued = tx(() => submitDesignerDraft(db, 'a', reject.id, 1));
    assert.equal(tx(() => rejectDesignerDraft(db, 'a', reject.id, queued.revision)).status, 'rejected');
    assert.equal(live().name, 'Новый');
  } finally { db.close(); }
});
