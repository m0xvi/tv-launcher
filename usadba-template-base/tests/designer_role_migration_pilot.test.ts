import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { applyDesignerRolePilot, migrateDesignerDraftSchema, migrateDesignerReviewScenesSchema, matchesDesignerPilotSchema } from '../server/designerRoleMigrationPilot';
import { createDesignerFontNamesSchema } from '../server/designerFontNames';

const migrations = path.resolve('db/migrations');
const candidate = path.resolve('db/designer/role-pilot-candidate.sql');
function fixture() {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys=ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  for (const name of fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join(migrations, name), 'utf8'));
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(name, 'test');
  }
  db.exec(`INSERT INTO properties(id,updated_at) VALUES ('hotel','now');
    INSERT INTO roles VALUES ('manager','manager','[]');
    INSERT INTO users VALUES ('user','user@invalid.test','Test','manager','manager','hotel','hash',1,'now');
    INSERT INTO property_memberships VALUES ('member','user','hotel','manager','now');`);
  return db;
}
const options = { enabled: true, isolatedCopyConfirmed: true };
function state(db: DatabaseSync) {
  return {
    schema: db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all(),
    users: db.prepare('SELECT * FROM users').all(), roles: db.prepare('SELECT * FROM roles').all(),
    memberships: db.prepare('SELECT * FROM property_memberships').all(),
  };
}

test('pilot migration defaults off, then commits on a known synthetic schema without creating accounts', () => {
  const db = fixture();
  try {
    const before = state(db);
    assert.deepEqual(applyDesignerRolePilot(db, migrations), { ok: false, reason: 'disabled' });
    assert.deepEqual(applyDesignerRolePilot(db, migrations, { enabled: true }), { ok: false, reason: 'copy_confirmation_required' });
    assert.deepEqual(state(db), before);
    assert.deepEqual(applyDesignerRolePilot(db, migrations, options), { ok: true, committed: true });
    const after = state(db);
    assert.deepEqual(after.users, before.users); assert.deepEqual(after.roles, before.roles); assert.deepEqual(after.memberships, before.memberships);
    assert.equal((db.prepare('SELECT version FROM designer_role_pilot_version').get() as {version: number}).version, 1);
    assert.equal(db.prepare("SELECT 1 FROM roles WHERE name='designer'").get(), undefined);
    db.exec("INSERT INTO roles VALUES ('synthetic-designer','designer','[]')");
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(applyDesignerRolePilot(db, migrations, options), { ok: false, reason: 'preflight', preflightReason: 'schema_mismatch' });
  } finally { db.close(); }
});

test('unexpected schemas, disabled foreign keys and injected read failure do not modify the copy', () => {
  const db = fixture(); const read = fs.readFileSync;
  try {
    db.exec('CREATE TABLE unexpected_private (value TEXT)'); const changed = state(db);
    assert.deepEqual(applyDesignerRolePilot(db, migrations, options), { ok: false, reason: 'preflight', preflightReason: 'schema_mismatch' });
    assert.deepEqual(state(db), changed); db.exec('DROP TABLE unexpected_private');
    const before = state(db); db.exec('PRAGMA foreign_keys=OFF');
    assert.deepEqual(applyDesignerRolePilot(db, migrations, options), { ok: false, reason: 'preflight', preflightReason: 'foreign_keys_disabled' });
    assert.deepEqual(state(db), before); db.exec('PRAGMA foreign_keys=ON');
    fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...args: any[]) => {
      if (String(file) === candidate) throw new Error('synthetic failure');
      return (read as (...args: any[]) => any)(file, ...args);
    }) as typeof fs.readFileSync;
    assert.deepEqual(applyDesignerRolePilot(db, migrations, options), { ok: false, reason: 'migration_failed' });
    assert.equal(db.isTransaction, false); assert.deepEqual(state(db), before);
  } finally { fs.readFileSync = read; db.close(); }
});

test('failure after table reconstruction rolls back the entire transaction', () => {
  const db = fixture(); const before = state(db); const execute = db.exec.bind(db);
  try {
    db.exec = ((sql: string) => {
      if (sql.startsWith('CREATE TABLE designer_role_pilot_version')) throw new Error('synthetic failure');
      execute(sql);
    }) as typeof db.exec;
    assert.deepEqual(applyDesignerRolePilot(db, migrations, options), { ok: false, reason: 'migration_failed' });
    assert.equal(db.isTransaction, false); assert.deepEqual(state(db), before);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});

test('role, session tables and role seed commit together on a synthetic copy', () => {
  const db = fixture(); const before = state(db);
  try {
    assert.deepEqual(applyDesignerRolePilot(db, migrations, { ...options, includeSessionSchema: true }), { ok: true, committed: true });
    const after = state(db);
    assert.deepEqual(after.users, before.users); assert.deepEqual(after.memberships, before.memberships);
    assert.equal(after.roles.length, before.roles.length + 1);
    assert.deepEqual(db.prepare("SELECT name,permissions_json FROM roles WHERE id='role-designer'").get(), Object.assign(Object.create(null), { name: 'designer', permissions_json: '[]' }));
    assert.equal((db.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as {n: number}).n, 0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});

test('session setup failure after table reconstruction rolls back the role and session changes', () => {
  const db = fixture(); const before = state(db); const execute = db.exec.bind(db);
  try {
    db.exec = ((sql: string) => {
      if (sql.startsWith('CREATE TABLE designer_role_pilot_version')) throw new Error('synthetic failure');
      execute(sql);
    }) as typeof db.exec;
    assert.deepEqual(applyDesignerRolePilot(db, migrations, { ...options, includeSessionSchema: true }), { ok: false, reason: 'migration_failed' });
    assert.deepEqual(state(db), before); assert.equal(db.isTransaction, false);
  } finally { db.close(); }
});

test('pilot SQL remains identical to the previously fault-tested laboratory candidates', () => {
  assert.equal(fs.readFileSync(candidate, 'utf8'), fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8'));
  assert.equal(fs.readFileSync(path.resolve('db/designer/session-pilot-candidate.sql'), 'utf8'), fs.readFileSync(path.resolve('experiments/designer-session-schema-candidate.sql'), 'utf8'));
  assert.equal(fs.readFileSync(path.resolve('db/designer/generation-pilot-candidate.sql'), 'utf8'), fs.readFileSync(path.resolve('experiments/designer-session-generation-candidate.sql'), 'utf8'));
});

test('combined review and scene migration is atomic and preserves existing data from both supported starting schemas', () => {
  for (const withDrafts of [false, true]) {
    const db = fixture();
    try {
      assert.deepEqual(applyDesignerRolePilot(db, migrations, { ...options, includeSessionSchema: true }), { ok: true, committed: true });
      db.exec('BEGIN IMMEDIATE'); createDesignerFontNamesSchema(db); db.exec('COMMIT');
      if (withDrafts) {
        assert.equal(migrateDesignerDraftSchema(db, migrations), 'created');
        db.prepare("INSERT INTO designer_draft_templates(id,property_id,name,status,revision,content_json,baseline_json,updated_at) VALUES ('draft-test','hotel','Example','draft',1,'{}','{}','now')").run();
      }
      const before = { users: db.prepare('SELECT * FROM users').all(), properties: db.prepare('SELECT * FROM properties').all(), roles: db.prepare('SELECT * FROM roles').all() };
      assert.equal(migrateDesignerReviewScenesSchema(db, migrations), 'created');
      assert.equal(migrateDesignerReviewScenesSchema(db, migrations), 'already-present');
      assert.equal(matchesDesignerPilotSchema(db, migrations), true);
      assert.deepEqual({ users: db.prepare('SELECT * FROM users').all(), properties: db.prepare('SELECT * FROM properties').all(), roles: db.prepare('SELECT * FROM roles').all() }, before);
      if (withDrafts) assert.ok(db.prepare("SELECT 1 FROM designer_draft_templates WHERE id='draft-test'").get());
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
  }
});
