import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

// This SQL is deliberately outside db/migrations: it is not deployable.
const candidate = fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8');
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = path.resolve('db/migrations');
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  db.exec(`
    INSERT INTO properties(id, updated_at) VALUES ('a','now'),('b','now');
    INSERT INTO roles VALUES ('r1','manager','["property:*"]'),('r2','receptionist','[]');
    INSERT INTO users VALUES ('u1','a@example.test','A','manager','r1','a','hash1',1,'then'),
      ('u2','b@example.test','B','receptionist','r2','b','hash2',0,'then');
    INSERT INTO property_memberships VALUES ('m1','u1','a','r1','then'),('m2','u2','b','r2','then');
  `);
  return db;
}
function snapshot(db: DatabaseSync) {
  return {
    roles: db.prepare('SELECT * FROM roles ORDER BY id').all(),
    users: db.prepare('SELECT * FROM users ORDER BY id').all(),
    memberships: db.prepare('SELECT * FROM property_memberships ORDER BY id').all(),
    schema: db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE tbl_name IN ('roles','users','property_memberships') ORDER BY type, name").all(),
  };
}

test('laboratory designer schema preserves populated users and memberships with foreign keys enabled', () => {
  const db = fixture();
  try {
    const before = snapshot(db);
    db.exec('BEGIN');
    try { db.exec(candidate); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
    const after = snapshot(db);
    assert.deepEqual(after.users, before.users);
    assert.deepEqual(after.roles, before.roles);
    assert.deepEqual(after.memberships, before.memberships);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
    db.exec("INSERT INTO roles VALUES ('r3','designer','[]'); INSERT INTO users VALUES ('u3','c@example.test','C','designer','r3','a','hash3',1,'then')");
    assert.throws(() => db.exec("INSERT INTO users VALUES ('u4','d@example.test','D','unknown',NULL,'a','hash4',1,'then')"), /CHECK constraint failed/);
    assert.throws(() => db.exec("INSERT INTO property_memberships VALUES ('bad','missing','a','r3','then')"), /FOREIGN KEY constraint failed/);
    db.exec("DELETE FROM users WHERE id = 'u1'");
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM property_memberships WHERE id='m1'").get() as { n: number }).n, 0);
  } finally { db.close(); }
});

test('failed laboratory migration rolls schema and original rows back atomically', () => {
  const db = fixture();
  try {
    // Emulate a pre-existing inconsistent historical database. Rebuilding must fail
    // rather than losing the bad membership; old schema and data must remain intact.
    db.exec("PRAGMA foreign_keys = OFF; INSERT INTO property_memberships VALUES ('broken','absent','a','r1','then'); PRAGMA foreign_keys = ON;");
    const before = snapshot(db);
    db.exec('BEGIN');
    assert.throws(() => db.exec(candidate), /FOREIGN KEY constraint failed/);
    db.exec('ROLLBACK');
    assert.deepEqual(snapshot(db), before);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 1);
  } finally { db.close(); }
});
