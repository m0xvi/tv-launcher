import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { initializeLabRecoveryControl, readLabRecoveryGeneration, beginLabRecovery, advanceLabRecovery } from '../experiments/designer-recovery-control';
import { issueGenerationLabSession, revokeGenerationLabSession, verifyGenerationLabSession } from '../experiments/designer-session-generation';

const sql = (file: string) => fs.readFileSync(path.resolve('experiments', file), 'utf8');
const G1 = 'gen_11111111111111111111111111111111'; const G2 = 'gen_22222222222222222222222222222222'; const G3 = 'gen_33333333333333333333333333333333';
const OP1 = 'op_11111111111111111111111111111111'; const OP2 = 'op_22222222222222222222222222222222';
function appFixture(db: DatabaseSync) {
  db.exec('PRAGMA foreign_keys=ON');
  for (const name of fs.readdirSync('db/migrations').filter(n => n.endsWith('.sql')).sort()) db.exec(fs.readFileSync(path.resolve('db/migrations', name), 'utf8'));
  db.exec('BEGIN IMMEDIATE');
  for (const file of ['designer-role-schema-candidate.sql', 'designer-session-schema-candidate.sql', 'designer-session-generation-candidate.sql']) db.exec(sql(file));
  db.exec('COMMIT');
  db.exec(`INSERT INTO properties(id,updated_at) VALUES ('hotel','now');
    INSERT INTO roles VALUES ('role-designer','designer','[]');
    INSERT INTO users VALUES ('user','user@invalid.test','User','designer','role-designer','hotel','hash',1,'then');
    INSERT INTO property_memberships VALUES ('member','user','hotel','role-designer','then')`);
}
function controlFixture(db: DatabaseSync) { db.exec('PRAGMA journal_mode=WAL'); db.exec(sql('designer-recovery-control-candidate.sql')); initializeLabRecoveryControl(db, G1); }
function tx<T>(db: DatabaseSync, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result = operation(); db.exec('COMMIT'); return result; }
  catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
}

test('synthetic control stays closed through restart, restore and review, then rejects old session', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-control-lab-'));
  const appPath = path.join(dir, 'app.db'); const appSnapshot = path.join(dir, 'app-snapshot.db');
  const controlPath = path.join(dir, 'control.db'); const controlSnapshot = path.join(dir, 'old-control.db');
  let app = new DatabaseSync(appPath); let control = new DatabaseSync(controlPath); let oldControl: DatabaseSync | undefined;
  const source = { readCurrent: () => readLabRecoveryGeneration(control) };
  try {
    appFixture(app); app.exec('PRAGMA journal_mode=WAL'); controlFixture(control);
    const token = tx(app, () => issueGenerationLabSession(app, source, 'user', 1000));
    await backup(app, appSnapshot); await backup(control, controlSnapshot);
    assert.equal(tx(app, () => revokeGenerationLabSession(app, source, token, 1000)), true);
    assert.equal(tx(app, () => verifyGenerationLabSession(app, source, token, 1000)), null);
    // Test models stopped traffic: this module does not stop processes itself.
    beginLabRecovery(control, OP1, G2);
    beginLabRecovery(control, OP1, G2); // idempotent after an uncertain response
    assert.throws(() => readLabRecoveryGeneration(control), /Recovery in progress/);
    assert.equal(tx(app, () => verifyGenerationLabSession(app, source, token, 1000)), null);
    assert.throws(() => tx(app, () => issueGenerationLabSession(app, source, 'user', 1000)));
    assert.throws(() => advanceLabRecovery(control, OP2, 'blocked'), /phase mismatch/);
    assert.throws(() => advanceLabRecovery(control, OP1, 'restored'), /phase mismatch/);
    control.close(); control = new DatabaseSync(controlPath);
    assert.throws(() => readLabRecoveryGeneration(control), /Recovery in progress/, 'gate survives restart');
    app.close(); fs.rmSync(`${appPath}-wal`, { force: true }); fs.rmSync(`${appPath}-shm`, { force: true }); fs.copyFileSync(appSnapshot, appPath);
    app = new DatabaseSync(appPath); app.exec('PRAGMA foreign_keys=ON');
    advanceLabRecovery(control, OP1, 'blocked');
    assert.throws(() => readLabRecoveryGeneration(control), /Recovery in progress/);
    control.close(); control = new DatabaseSync(controlPath);
    advanceLabRecovery(control, OP1, 'restored'); // simulated review, not verified by this prototype
    assert.throws(() => readLabRecoveryGeneration(control), /Recovery in progress/);
    assert.equal(tx(app, () => verifyGenerationLabSession(app, source, token, 1000)), null);
    control.close(); control = new DatabaseSync(controlPath);
    advanceLabRecovery(control, OP1, 'reviewed');
    assert.equal(readLabRecoveryGeneration(control), G2);
    assert.equal(tx(app, () => verifyGenerationLabSession(app, source, token, 1000)), null);
    const fresh = tx(app, () => issueGenerationLabSession(app, source, 'user', 1000));
    assert.ok(tx(app, () => verifyGenerationLabSession(app, source, fresh, 1000)));
    beginLabRecovery(control, OP1, G2); assert.equal(readLabRecoveryGeneration(control), G2, 'retry after completion does not close gate again');
    assert.throws(() => beginLabRecovery(control, OP2, G1), /Generation already used/);
    oldControl = new DatabaseSync(controlSnapshot);
    assert.equal(tx(app, () => verifyGenerationLabSession(app, { readCurrent: () => readLabRecoveryGeneration(oldControl!) }, token, 1000))?.id, 'user', 'rolling back the control DB revives the session');
    beginLabRecovery(control, OP2, G3);
    assert.throws(() => beginLabRecovery(control, OP1, G2), /Recovery unavailable/);
    assert.equal(tx(app, () => verifyGenerationLabSession(app, source, fresh, 1000)), null);
    assert.equal((app.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
    assert.deepEqual(app.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { oldControl?.close(); control.close(); app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('control rejects missing/corrupt schema, concurrent writer and illegal state transitions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-control-errors-')); const filename = path.join(dir, 'control.db');
  const control = new DatabaseSync(filename); let other: DatabaseSync | undefined;
  try {
    assert.throws(() => readLabRecoveryGeneration(control));
    controlFixture(control);
    assert.throws(() => initializeLabRecoveryControl(control, G2));
    assert.throws(() => beginLabRecovery(control, 'invalid', G2));
    assert.throws(() => beginLabRecovery(control, OP1, G1), /Generation already used/);
    control.prepare('INSERT INTO designer_recovery_operations VALUES (?,?)').run(OP2, G2);
    assert.throws(() => beginLabRecovery(control, OP1, G2), 'failure after generation insertion rolls the transaction back');
    assert.equal(control.prepare('SELECT 1 FROM designer_recovery_generations WHERE generation=?').get(G2), undefined);
    assert.equal(readLabRecoveryGeneration(control), G1);
    control.prepare('DELETE FROM designer_recovery_operations WHERE operation=?').run(OP2);
    other = new DatabaseSync(filename); other.exec('PRAGMA busy_timeout=10');
    control.exec('BEGIN IMMEDIATE');
    assert.throws(() => beginLabRecovery(other!, OP1, G2)); control.exec('ROLLBACK');
    assert.equal(readLabRecoveryGeneration(other), G1, 'failed competing writer did not advance state');
    beginLabRecovery(other, OP1, G2); assert.throws(() => readLabRecoveryGeneration(control));
    assert.throws(() => advanceLabRecovery(control, OP1, 'reviewed'), /phase mismatch/);
    control.exec('CREATE TEMP TABLE designer_recovery_control(singleton INTEGER)');
    assert.throws(() => readLabRecoveryGeneration(control)); control.exec('DROP TABLE temp.designer_recovery_control');
    control.exec('DROP TABLE designer_recovery_operations');
    assert.throws(() => readLabRecoveryGeneration(control));
    assert.throws(() => advanceLabRecovery(control, OP1, 'blocked'));
  } finally { other?.close(); control.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
