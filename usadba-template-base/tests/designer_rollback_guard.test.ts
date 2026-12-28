import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { assessDesignerRollbackSnapshot } from '../experiments/designer-rollback-guard';

const migrations = path.resolve('db/migrations');
const candidate = fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8');
function fixture() {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys=ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  for (const file of fs.readdirSync(migrations).filter(file => file.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join(migrations, file), 'utf8'));
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(file, 'fixture');
  }
  db.exec(`INSERT INTO properties(id,updated_at) VALUES ('hotel-a','now'),('hotel-b','now');
    INSERT INTO roles VALUES ('manager-role','manager','[]');
    INSERT INTO users VALUES ('manager-id','manager@invalid.test','Manager','manager','manager-role','hotel-a','hash',1,'now');
    INSERT INTO property_memberships VALUES ('membership','manager-id','hotel-a','manager-role','now');
    BEGIN IMMEDIATE;`);
  db.exec(candidate); db.exec('COMMIT');
  return db;
}
function assessment(db: DatabaseSync) {
  db.exec('PRAGMA query_only=ON; BEGIN');
  try { return assessDesignerRollbackSnapshot(db, migrations); }
  finally { db.exec('ROLLBACK; PRAGMA query_only=OFF'); }
}
function snapshot(db: DatabaseSync) {
  return {
    roles: db.prepare('SELECT * FROM roles ORDER BY id').all(), users: db.prepare('SELECT * FROM users ORDER BY id').all(),
    memberships: db.prepare('SELECT * FROM property_memberships ORDER BY id').all(), properties: db.prepare('SELECT * FROM properties ORDER BY id').all(),
    schema: db.prepare('SELECT * FROM sqlite_schema ORDER BY type, name').all(),
  };
}

test('rollback assessment never authorizes changes and blocks even inactive designer records', () => {
  const db = fixture();
  try {
    db.prepare('UPDATE properties SET subtitle = ? WHERE id = ?').run('LATER-VISUAL-CHANGE', 'hotel-a');
    let before = snapshot(db);
    assert.deepEqual(assessment(db), { status: 'no_designer_rows_detected', authorized: false });
    assert.deepEqual(snapshot(db), before, 'even the non-blocked result makes no changes');
    db.exec("INSERT INTO roles VALUES ('designer-role','designer','[]')");
    before = snapshot(db); assert.deepEqual(assessment(db), { status: 'blocked', reason: 'designer_data_present' }); assert.deepEqual(snapshot(db), before);
    db.exec(`INSERT INTO users VALUES ('designer-id','PRIVATE-EMAIL@invalid.test','PRIVATE-NAME','designer','designer-role','hotel-a','PRIVATE-HASH',0,'now');
      INSERT INTO property_memberships VALUES ('designer-member','designer-id','hotel-a','designer-role','now')`);
    before = snapshot(db); const blocked = assessment(db);
    assert.deepEqual(blocked, { status: 'blocked', reason: 'designer_data_present' }); assert.doesNotMatch(JSON.stringify(blocked), /PRIVATE|hotel-a|designer-id/);
    assert.deepEqual(snapshot(db), before, 'inactive designer, membership and later hotel change remain intact');
    db.exec("UPDATE users SET is_active=1 WHERE id='designer-id'");
    before = snapshot(db); assert.deepEqual(assessment(db), blocked); assert.deepEqual(snapshot(db), before);
    assert.throws(() => db.exec("DELETE FROM roles WHERE id='designer-role'"), /FOREIGN KEY constraint failed/);
  } finally { db.close(); }
});

test('rollback assessment rejects writable contexts, unexpected schemas, bad foreign keys and other unknown states', () => {
  const db = fixture();
  try {
    assert.deepEqual(assessDesignerRollbackSnapshot(db, migrations), { status: 'blocked', reason: 'read_only_snapshot_required' });
    db.exec('BEGIN'); assert.deepEqual(assessDesignerRollbackSnapshot(db, migrations), { status: 'blocked', reason: 'read_only_snapshot_required' }); db.exec('ROLLBACK');
    db.exec('CREATE INDEX unexpected_users ON users(name)');
    assert.deepEqual(assessment(db), { status: 'blocked', reason: 'schema_mismatch' }); db.exec('DROP INDEX unexpected_users');
    db.exec('CREATE TEMP TABLE unexpected_temp(x)');
    assert.deepEqual(assessment(db), { status: 'blocked', reason: 'attachments_or_temp' }); db.exec('DROP TABLE temp.unexpected_temp');
    db.exec("DELETE FROM schema_migrations WHERE version='010_tv_fonts.sql'");
    assert.deepEqual(assessment(db), { status: 'blocked', reason: 'migration_set' });
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run('010_tv_fonts.sql', 'fixture');
    db.exec("PRAGMA foreign_keys=OFF; INSERT INTO property_memberships VALUES ('invalid','missing','hotel-a','manager-role','now')");
    assert.deepEqual(assessment(db), { status: 'blocked', reason: 'foreign_keys_disabled' });
    db.exec('PRAGMA foreign_keys=ON');
    assert.deepEqual(assessment(db), { status: 'blocked', reason: 'foreign_keys' });
  } finally { db.close(); }
});
