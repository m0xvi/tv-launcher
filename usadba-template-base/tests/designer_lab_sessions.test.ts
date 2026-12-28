import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { issueLabDesignerSession, revokeLabDesignerSession, verifyLabDesignerSession } from '../experiments/designer-session-service';

const dir = path.resolve('db/migrations');
const candidate = fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8');
const sessions = fs.readFileSync(path.resolve('experiments/designer-session-schema-candidate.sql'), 'utf8');
function fixture(db: DatabaseSync) {
  db.exec('PRAGMA foreign_keys=ON');
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.sql')).sort()) db.exec(fs.readFileSync(path.join(dir, name), 'utf8'));
  db.exec('BEGIN IMMEDIATE'); db.exec(candidate); db.exec(sessions); db.exec('COMMIT');
  db.exec(`INSERT INTO properties(id,updated_at) VALUES ('hotel-a','now'),('hotel-b','now');
    INSERT INTO roles VALUES ('role-designer','designer','[]'),('role-manager','manager','[]');
    INSERT INTO users VALUES ('alice','alice@invalid.test','Alice','designer','role-designer','hotel-a','hash-a',1,'then'),
      ('bob','bob@invalid.test','Bob','designer','role-designer','hotel-b','hash-b',1,'then');
    INSERT INTO property_memberships VALUES ('member-a','alice','hotel-a','role-designer','then'),('member-b','bob','hotel-b','role-designer','then');`);
}
function mint(db: DatabaseSync, id = 'alice', now = 1000) {
  db.exec('BEGIN IMMEDIATE');
  try { const token = issueLabDesignerSession(db, id, now); db.exec('COMMIT'); return token; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

test('lab sessions persist only digests, expire, support logout and never accept legacy JWTs', () => {
  const db = new DatabaseSync(':memory:');
  try {
    fixture(db);
    assert.throws(() => issueLabDesignerSession(db, 'alice', 1000), /Session unavailable/);
    const token = mint(db); const other = mint(db);
    assert.notEqual(token, other); assert.match(token, /^dls_[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(verifyLabDesignerSession(db, token, 1000), { id: 'alice', propertyId: 'hotel-a' });
    assert.equal(verifyLabDesignerSession(db, token, 999), null);
    assert.equal(verifyLabDesignerSession(db, token, 1000 + 8 * 60 * 60 * 1000), null);
    assert.equal(verifyLabDesignerSession(db, 'eyJhbGci.fake.jwt', 1000), null);
    assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM designer_lab_sessions').all()), new RegExp(token));
    db.exec('BEGIN IMMEDIATE'); assert.equal(revokeLabDesignerSession(db, token), true); db.exec('COMMIT');
    assert.equal(verifyLabDesignerSession(db, token, 1000), null); assert.ok(verifyLabDesignerSession(db, other, 1000));
    db.exec('BEGIN IMMEDIATE'); assert.equal(revokeLabDesignerSession(db, token), false); db.exec('COMMIT');
    db.exec('BEGIN IMMEDIATE'); const rolledBack = issueLabDesignerSession(db, 'alice', 1000); db.exec('ROLLBACK');
    assert.equal(verifyLabDesignerSession(db, rolledBack, 1000), null);
  } finally { db.close(); }
});

test('revoked lab sessions cannot revive when memberships, accounts, roles or hotels are restored', () => {
  const db = new DatabaseSync(':memory:');
  try {
    fixture(db);
    const bob = mint(db, 'bob');
    const cases: Array<{ change: string; restore: string; affectsBob?: boolean }> = [
      { change: "DELETE FROM property_memberships WHERE id='member-a'", restore: "INSERT INTO property_memberships VALUES ('member-a','alice','hotel-a','role-designer','then')" },
      { change: "UPDATE property_memberships SET role_id='role-manager' WHERE id='member-a'", restore: "UPDATE property_memberships SET role_id='role-designer' WHERE id='member-a'" },
      { change: "INSERT INTO property_memberships VALUES ('extra','alice','hotel-b','role-designer','then')", restore: "DELETE FROM property_memberships WHERE id='extra'" },
      { change: "UPDATE users SET is_active=0 WHERE id='alice'", restore: "UPDATE users SET is_active=1 WHERE id='alice'" },
      { change: "UPDATE users SET password_hash='new-hash' WHERE id='alice'", restore: "UPDATE users SET password_hash='hash-a' WHERE id='alice'" },
      { change: "UPDATE users SET email='changed@invalid.test' WHERE id='alice'", restore: "UPDATE users SET email='alice@invalid.test' WHERE id='alice'" },
      { change: "UPDATE users SET property_id='hotel-b' WHERE id='alice'; UPDATE property_memberships SET property_id='hotel-b' WHERE id='member-a'", restore: "UPDATE users SET property_id='hotel-a' WHERE id='alice'; UPDATE property_memberships SET property_id='hotel-a' WHERE id='member-a'" },
      { change: "UPDATE properties SET archived_at='now' WHERE id='hotel-a'", restore: "UPDATE properties SET archived_at=NULL WHERE id='hotel-a'" },
      { change: `UPDATE roles SET permissions_json='["*"]' WHERE id='role-designer'`, restore: "UPDATE roles SET permissions_json='[]' WHERE id='role-designer'", affectsBob: true },
    ];
    for (const item of cases) {
      const token = mint(db);
      db.exec('BEGIN IMMEDIATE'); db.exec(item.change); db.exec('COMMIT');
      assert.equal(verifyLabDesignerSession(db, token, 1000), null, item.change);
      if (!item.affectsBob) assert.ok(verifyLabDesignerSession(db, bob, 1000), 'other hotel session remains');
      db.exec('BEGIN IMMEDIATE'); db.exec(item.restore); db.exec('COMMIT');
      assert.equal(verifyLabDesignerSession(db, token, 1000), null, `must not revive: ${item.change}`);
      assert.ok(verifyLabDesignerSession(db, mint(db), 1000));
    }
    assert.equal(verifyLabDesignerSession(db, bob, 1000), null, 'role permission change revokes sessions for both hotels');
  } finally { db.close(); }
});

test('transaction rollback restores a session, quota is bounded, and disabled foreign keys fail closed', () => {
  const db = new DatabaseSync(':memory:');
  try {
    fixture(db); const token = mint(db);
    db.exec('BEGIN IMMEDIATE'); db.exec("DELETE FROM property_memberships WHERE id='member-a'");
    assert.equal(verifyLabDesignerSession(db, token, 1000), null); db.exec('ROLLBACK');
    assert.ok(verifyLabDesignerSession(db, token, 1000), 'rolled-back revocation is not effective');
    db.exec('BEGIN IMMEDIATE');
    for (let i = 0; i < 9; i++) issueLabDesignerSession(db, 'alice', 1000);
    assert.throws(() => issueLabDesignerSession(db, 'alice', 1000), /Session unavailable/);
    db.exec('ROLLBACK'); assert.ok(verifyLabDesignerSession(db, token, 1000));
    db.exec('PRAGMA foreign_keys=OFF'); assert.equal(verifyLabDesignerSession(db, token, 1000), null);
    db.exec('BEGIN'); assert.throws(() => issueLabDesignerSession(db, 'alice', 1000), /Session unavailable/); db.exec('ROLLBACK');
  } finally { db.close(); }
});

test('committed membership revocation survives restart across SQLite connections', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-session-lab-')); const filename = path.join(temp, 'test.db');
  const writer = new DatabaseSync(filename); let reader: DatabaseSync | undefined;
  try {
    fixture(writer); writer.exec('PRAGMA journal_mode=WAL'); const token = mint(writer);
    reader = new DatabaseSync(filename); reader.exec('PRAGMA foreign_keys=ON');
    writer.exec("BEGIN IMMEDIATE; DELETE FROM property_memberships WHERE id='member-a'");
    assert.ok(verifyLabDesignerSession(reader, token, 1000), 'uncommitted change is not yet visible');
    writer.exec('COMMIT'); assert.equal(verifyLabDesignerSession(reader, token, 1000), null);
    writer.exec("BEGIN IMMEDIATE; INSERT INTO property_memberships VALUES ('member-a','alice','hotel-a','role-designer','then'); COMMIT");
    assert.equal(verifyLabDesignerSession(reader, token, 1000), null);
    reader.close(); reader = new DatabaseSync(filename); reader.exec('PRAGMA foreign_keys=ON');
    assert.equal(verifyLabDesignerSession(reader, token, 1000), null);
    assert.equal((reader.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
    assert.deepEqual(reader.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { reader?.close(); writer.close(); fs.rmSync(temp, { recursive: true, force: true }); }
});

test('laboratory sessions fail closed while expected schema or triggers are missing or altered', () => {
  for (const alteration of [
    "DROP TRIGGER designer_lab_membership_delete",
    "CREATE TRIGGER unrelated_users_trigger AFTER UPDATE ON users BEGIN SELECT 1; END",
    "CREATE TEMP TRIGGER unexpected_temp AFTER UPDATE ON main.users BEGIN SELECT 1; END",
    "ATTACH DATABASE ':memory:' AS unexpected",
  ]) {
    const db = new DatabaseSync(':memory:');
    try {
      fixture(db); const token = mint(db);
      db.exec(alteration);
      assert.equal(verifyLabDesignerSession(db, token, 1000), null, alteration);
      db.exec('BEGIN IMMEDIATE'); assert.throws(() => issueLabDesignerSession(db, 'alice', 1000)); db.exec('ROLLBACK');
    } finally { db.close(); }
  }
});
