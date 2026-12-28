import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { inspectDesignerSchema } from '../experiments/designer-schema-preflight';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-preflight-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-preflight-test-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'designer-preflight-password';
const appDb = await import('../server/db');
const migrations = path.resolve('db/migrations');

function inspect(db: DatabaseSync) {
  db.exec('BEGIN IMMEDIATE');
  try { return inspectDesignerSchema(db, migrations); }
  finally { db.exec('ROLLBACK'); }
}

test('preflight accepts stock synthetic database and rejects unexamined schema changes', () => {
  const db = appDb.getDb();
  try {
    const hotel = appDb.addProperty({ name: 'Test', type: 'hotel' });
    appDb.createUser({ email: 'preflight@example.test', name: 'Manager', password: 'test-password-123', role: 'manager', propertyId: hotel.id });
    assert.deepEqual(inspectDesignerSchema(db, migrations), { ok: false, reason: 'transaction_required' });
    assert.deepEqual(inspect(db), { ok: true });
    for (const [create, drop] of [
      ['CREATE INDEX experimental_user_index ON users(name)', 'DROP INDEX experimental_user_index'],
      ['CREATE TRIGGER experimental_users AFTER UPDATE ON users BEGIN SELECT 1; END', 'DROP TRIGGER experimental_users'],
      ['CREATE TABLE experimental_ref (uid TEXT REFERENCES users(id) ON DELETE CASCADE)', 'DROP TABLE experimental_ref'],
      ['CREATE VIEW experimental_view AS SELECT id FROM users', 'DROP VIEW experimental_view'],
    ]) {
      db.exec(create); assert.deepEqual(inspect(db), { ok: false, reason: 'schema_mismatch' }, create); db.exec(drop);
    }
    db.exec('CREATE TEMP TABLE experiment_roles(x)');
    assert.deepEqual(inspect(db), { ok: false, reason: 'attachments_or_temp' });
    db.exec('DROP TABLE temp.experiment_roles');
    db.exec("ATTACH DATABASE ':memory:' AS extra");
    assert.deepEqual(inspect(db), { ok: false, reason: 'attachments_or_temp' });
    db.exec('DETACH DATABASE extra');
    db.exec("DELETE FROM schema_migrations WHERE version = '010_tv_fonts.sql'");
    assert.deepEqual(inspect(db), { ok: false, reason: 'migration_set' });
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run('010_tv_fonts.sql', 'test');
    assert.deepEqual(inspect(db), { ok: true });
  } finally { appDb.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('preflight rejects dangling foreign keys and active staff without a valid hotel', () => {
  const db = appDb.getDb();
  try {
    const hotel = appDb.addProperty({ name: 'Test', type: 'hotel' });
    const staff = appDb.createUser({ email: 'dangling@example.test', name: 'Staff', password: 'test-password-123', role: 'manager', propertyId: hotel.id });
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare("INSERT INTO property_memberships VALUES ('bad', 'missing', ?, 'role-manager', 'now')").run(hotel.id);
    assert.deepEqual(inspect(db), { ok: false, reason: 'foreign_keys_disabled' });
    db.exec('PRAGMA foreign_keys = ON');
    assert.deepEqual(inspect(db), { ok: false, reason: 'foreign_keys' });
    db.exec("DELETE FROM property_memberships WHERE id = 'bad'");
    db.prepare('UPDATE users SET property_id = NULL WHERE id = ?').run(staff.id);
    assert.deepEqual(inspect(db), { ok: false, reason: 'unscoped_staff' });
    db.prepare('UPDATE users SET property_id = ? WHERE id = ?').run('missing-property', staff.id);
    assert.deepEqual(inspect(db), { ok: false, reason: 'unscoped_staff' });
  } finally { appDb.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('guarded laboratory exercise preserves all staff rows and can be rolled back', () => {
  const db = appDb.getDb();
  try {
    const hotel = appDb.addProperty({ name: 'Test', type: 'hotel' });
    const user = appDb.createUser({ email: 'fixture@example.test', name: 'Staff', password: 'test-password-123', role: 'manager', propertyId: hotel.id });
    assert.ok(db.prepare('SELECT 1 FROM property_memberships WHERE user_id = ? AND property_id = ?').get(user.id, hotel.id));
    const snapshot = () => ({
      roles: db.prepare('SELECT * FROM roles ORDER BY id').all(),
      users: db.prepare('SELECT * FROM users ORDER BY id').all(),
      memberships: db.prepare('SELECT * FROM property_memberships ORDER BY id').all(),
    });
    const before = snapshot();
    db.exec('BEGIN IMMEDIATE');
    try {
      assert.deepEqual(inspectDesignerSchema(db, migrations), { ok: true });
      db.exec(fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8'));
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.deepEqual(snapshot(), before);
      db.exec('ROLLBACK');
    } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(inspect(db), { ok: true }, 'old schema restored after rollback');
  } finally { appDb.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
