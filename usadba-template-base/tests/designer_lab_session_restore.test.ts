import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { issueGenerationLabSession, revokeGenerationLabSession, verifyGenerationLabSession, type LabGenerationSource } from '../experiments/designer-session-generation';
import { verifyLabDesignerSession } from '../experiments/designer-session-service';

const sql = (name: string) => fs.readFileSync(path.resolve('experiments', name), 'utf8');
const G1 = 'gen_11111111111111111111111111111111';
const G2 = 'gen_22222222222222222222222222222222';
function fixture(db: DatabaseSync) {
  db.exec('PRAGMA foreign_keys=ON');
  for (const name of fs.readdirSync('db/migrations').filter(n => n.endsWith('.sql')).sort()) db.exec(fs.readFileSync(path.resolve('db/migrations', name), 'utf8'));
  db.exec('BEGIN IMMEDIATE'); db.exec(sql('designer-role-schema-candidate.sql'));
  db.exec(sql('designer-session-schema-candidate.sql')); db.exec(sql('designer-session-generation-candidate.sql')); db.exec('COMMIT');
  db.exec(`INSERT INTO properties(id,updated_at) VALUES ('hotel','now');
    INSERT INTO roles VALUES ('role-designer','designer','[]');
    INSERT INTO users VALUES ('user','user@invalid.test','User','designer','role-designer','hotel','hash',1,'then');
    INSERT INTO property_memberships VALUES ('member','user','hotel','role-designer','then')`);
}
function tx<T>(db: DatabaseSync, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result = operation(); db.exec('COMMIT'); return result; }
  catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
}

test('synthetic backup can revive a logout unless an independent generation advances before restore', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-lab-restore-'));
  const live = new DatabaseSync(path.join(tmp, 'live.db')); let restored: DatabaseSync | undefined;
  let generation = G1; const source: LabGenerationSource = { readCurrent: () => generation };
  try {
    fixture(live); live.exec('PRAGMA journal_mode=WAL');
    const token = tx(live, () => issueGenerationLabSession(live, source, 'user', 1000));
    assert.ok(tx(live, () => verifyGenerationLabSession(live, source, token, 1000)));
    const filename = path.join(tmp, 'snapshot.db'); await backup(live, filename);
    assert.equal(tx(live, () => revokeGenerationLabSession(live, source, token, 1000)), true);
    assert.equal(tx(live, () => verifyGenerationLabSession(live, source, token, 1000)), null);
    restored = new DatabaseSync(filename); restored.exec('PRAGMA foreign_keys=ON');
    assert.ok(tx(restored, () => verifyGenerationLabSession(restored!, source, token, 1000)), 'without external rotation the backup resurrects the session');
    generation = G2;
    assert.equal(tx(restored, () => verifyGenerationLabSession(restored!, source, token, 1000)), null);
    assert.ok(verifyLabDesignerSession(restored, token, 1000), 'old unbound entry point bypasses generation and must not be exposed');
    const newToken = tx(restored, () => issueGenerationLabSession(restored!, source, 'user', 1000));
    assert.ok(tx(restored, () => verifyGenerationLabSession(restored!, source, newToken, 1000)));
    assert.equal(tx(restored, () => verifyGenerationLabSession(restored!, source, token, 1000)), null);
    restored.close(); restored = new DatabaseSync(filename); restored.exec('PRAGMA foreign_keys=ON');
    assert.equal(tx(restored, () => verifyGenerationLabSession(restored!, source, token, 1000)), null);
    assert.ok(tx(restored, () => verifyGenerationLabSession(restored!, source, newToken, 1000)));
    generation = G1;
    assert.ok(tx(restored, () => verifyGenerationLabSession(restored!, source, token, 1000)), 'rolling back the external source revives it: this prototype cannot prevent that');
    assert.equal((restored.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
    assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { restored?.close(); live.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('missing source, schema, binding or foreign keys fail closed; generation changes roll back issuance', () => {
  const db = new DatabaseSync(':memory:');
  try {
    fixture(db);
    const good = { readCurrent: () => G1 };
    const token = tx(db, () => issueGenerationLabSession(db, good, 'user', 1000));
    const other = tx(db, () => issueGenerationLabSession(db, good, 'user', 1000));
    assert.equal(tx(db, () => revokeGenerationLabSession(db, good, other, 1000)), true);
    assert.ok(tx(db, () => verifyGenerationLabSession(db, good, token, 1000)));
    assert.equal(Number((db.prepare('SELECT count(*) AS n FROM designer_lab_session_generations').get() as { n: number }).n), 1, 'logout cascades binding deletion');
    assert.equal(verifyGenerationLabSession(db, good, token, 1000), null, 'a transaction is required');
    for (const source of [{ readCurrent: () => '' }, { readCurrent: () => { throw new Error('offline'); } }]) {
      assert.equal(tx(db, () => verifyGenerationLabSession(db, source, token, 1000)), null);
      assert.throws(() => tx(db, () => issueGenerationLabSession(db, source, 'user', 1000)));
    }
    let reads = 0; const changing = { readCurrent: () => ++reads === 1 ? G1 : G2 };
    const count = () => Number((db.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as { n: number }).n);
    const before = count(); assert.throws(() => tx(db, () => issueGenerationLabSession(db, changing, 'user', 1000)), /Generation changed/); assert.equal(count(), before);
    reads = 0; assert.equal(tx(db, () => verifyGenerationLabSession(db, changing, token, 1000)), null);
    db.exec('CREATE TEMP TABLE users(id TEXT)'); assert.equal(tx(db, () => verifyGenerationLabSession(db, good, token, 1000)), null); db.exec('DROP TABLE temp.users');
    db.exec('PRAGMA foreign_keys=OFF'); assert.equal(tx(db, () => verifyGenerationLabSession(db, good, token, 1000)), null); db.exec('PRAGMA foreign_keys=ON');
    db.exec('DELETE FROM designer_lab_session_generations'); assert.equal(tx(db, () => verifyGenerationLabSession(db, good, token, 1000)), null);
    db.exec('DROP TABLE designer_lab_session_generations'); assert.equal(tx(db, () => verifyGenerationLabSession(db, good, token, 1000)), null);
    assert.throws(() => tx(db, () => issueGenerationLabSession(db, good, 'user', 1000)));
  } finally { db.close(); }
});

test('synthetic stopped-restore model: deleting every lab session rejects old tokens, but another unprocessed restore revives them', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-lab-clear-'));
  const live = new DatabaseSync(path.join(tmp, 'live.db'));
  let restored: DatabaseSync | undefined;
  let repeated: DatabaseSync | undefined;
  const source: LabGenerationSource = { readCurrent: () => G1 };
  try {
    fixture(live);
    const token = tx(live, () => issueGenerationLabSession(live, source, 'user', 1000));
    const second = tx(live, () => issueGenerationLabSession(live, source, 'user', 1000));
    const firstSnapshot = path.join(tmp, 'snapshot.db');
    const secondSnapshot = path.join(tmp, 'repeated.db');
    await backup(live, firstSnapshot);
    fs.copyFileSync(firstSnapshot, secondSnapshot);
    assert.equal(tx(live, () => revokeGenerationLabSession(live, source, token, 1000)), true);
    restored = new DatabaseSync(firstSnapshot); restored.exec('PRAGMA foreign_keys=ON');
    assert.ok(tx(restored, () => verifyGenerationLabSession(restored!, source, token, 1000)));
    assert.ok(verifyLabDesignerSession(restored, token, 1000));

    // Inject an SQLite failure. No part of the cleanup is committed.
    restored.exec("CREATE TRIGGER reject_lab_purge BEFORE DELETE ON designer_lab_sessions BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;");
    assert.throws(() => tx(restored!, () => restored!.exec('DELETE FROM designer_lab_sessions')), /synthetic failure/);
    assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as {n: number}).n, 2);
    assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_session_generations').get() as {n: number}).n, 2);
    restored.exec('DROP TRIGGER reject_lab_purge');
    tx(restored, () => restored!.exec('DELETE FROM designer_lab_sessions'));
    assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as {n: number}).n, 0);
    assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_session_generations').get() as {n: number}).n, 0);
    restored.close(); restored = new DatabaseSync(firstSnapshot); restored.exec('PRAGMA foreign_keys=ON');
    for (const old of [token, second]) {
      assert.equal(verifyLabDesignerSession(restored, old, 1000), null);
      assert.equal(tx(restored, () => verifyGenerationLabSession(restored!, source, old, 1000)), null);
    }
    const fresh = tx(restored, () => issueGenerationLabSession(restored!, source, 'user', 1000));
    assert.ok(tx(restored, () => verifyGenerationLabSession(restored!, source, fresh, 1000)));
    assert.equal((restored.prepare('PRAGMA integrity_check').get() as {integrity_check: string}).integrity_check, 'ok');
    assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), []);

    // The offline cleanup is not durable across a later restore of an older copy.
    repeated = new DatabaseSync(secondSnapshot); repeated.exec('PRAGMA foreign_keys=ON');
    assert.ok(tx(repeated, () => verifyGenerationLabSession(repeated!, source, token, 1000)));
  } finally { repeated?.close(); restored?.close(); live.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
