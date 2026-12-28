import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { inspectDesignerSchema } from '../experiments/designer-schema-preflight';
import { exerciseDesignerSchema } from '../experiments/designer-schema-exercise';

// Synthetic fixtures only; the candidate is intentionally not a production migration.
const migrations = path.resolve('db/migrations');
const candidateFile = path.resolve('experiments/designer-role-schema-candidate.sql');
const candidate = fs.readFileSync(candidateFile, 'utf8');
const statements = candidate.split(';').map(statement => statement.trim()).filter(Boolean);
function populate(db: DatabaseSync) {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  for (const name of fs.readdirSync(migrations).filter(file => file.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join(migrations, name), 'utf8'));
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(name, 'fixture');
  }
  db.exec(`
    INSERT INTO properties(id, updated_at) VALUES ('a','now'),('b','now');
    INSERT INTO roles VALUES ('admin','super_admin','["*"]'),('manager','manager','["hotel"]'),('desk','receptionist','[]');
    INSERT INTO users VALUES ('one','one@invalid.test','One','manager','manager','a','hash1',1,'then'),
      ('two','two@invalid.test','Two','receptionist','desk','b','hash2',0,'then'),
      ('three','three@invalid.test','Three','super_admin','admin',NULL,'hash3',1,'then');
    INSERT INTO property_memberships VALUES ('m1','one','a','manager','then'),('m2','two','b','desk','then');
  `);
}
function snapshot(db: DatabaseSync) {
  const schema = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>;
  return { schema, data: tables.map(({ name }) => ({ name, rows: db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}" ORDER BY rowid`).all() })) };
}
function assertHealthy(db: DatabaseSync) {
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
}

test('injected failures at every candidate statement boundary restore all synthetic tables and schema', () => {
  const db = new DatabaseSync(':memory:');
  try {
    populate(db); const before = snapshot(db); assert.equal(statements.length, 15);
    for (let boundary = 0; boundary <= statements.length; boundary++) {
      db.exec('BEGIN IMMEDIATE');
      assert.deepEqual(inspectDesignerSchema(db, migrations), { ok: true });
      for (const statement of statements.slice(0, boundary)) db.exec(statement);
      assert.throws(() => db.exec('SELECT * FROM injected_failure_table'));
      db.exec('ROLLBACK');
      assert.deepEqual(snapshot(db), before, `boundary ${boundary}`);
      assert.deepEqual(db.prepare('SELECT name FROM temp.sqlite_schema').all(), []);
      assertHealthy(db);
    }
  } finally { db.close(); }
});

test('abrupt process termination before commit recovers a synthetic database in rollback and WAL modes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-crash-fixture-'));
  try {
    const base = path.join(dir, 'base.db');
    const setup = new DatabaseSync(base); populate(setup); const before = snapshot(setup); setup.close();
    const child = `
      import fs from 'node:fs'; import { DatabaseSync } from 'node:sqlite';
      const [file, source, stage, journal] = process.argv.slice(1);
      const sql = fs.readFileSync(source, 'utf8').split(';').map(s => s.trim()).filter(Boolean);
      const db = new DatabaseSync(file); db.exec('PRAGMA foreign_keys=ON'); db.exec('PRAGMA journal_mode=' + journal); db.exec('BEGIN IMMEDIATE');
      for (const statement of sql.slice(0, Number(stage))) db.exec(statement);
      process.kill(process.pid, 'SIGKILL');
    `;
    for (const journal of ['DELETE', 'WAL']) {
      for (let boundary = 0; boundary <= statements.length; boundary++) {
        const file = path.join(dir, `${journal}-${boundary}.db`); fs.copyFileSync(base, file);
        const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', child, file, candidateFile, String(boundary), journal], { encoding: 'utf8', timeout: 20000 });
        assert.equal(run.signal, 'SIGKILL', `${journal} boundary ${boundary}: ${run.stderr}`);
        const recovered = new DatabaseSync(file);
        try {
          recovered.exec('PRAGMA foreign_keys = ON');
          assert.deepEqual(snapshot(recovered), before, `${journal} boundary ${boundary}`);
          assertHealthy(recovered);
        } finally { recovered.close(); }
      }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('write lock blocks competing writers during the experiment and does not replace a post-commit rollback plan', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-lock-fixture-')); const file = path.join(dir, 'test.db');
  const first = new DatabaseSync(file); let second: DatabaseSync | undefined;
  try {
    populate(first); const before = snapshot(first);
    second = new DatabaseSync(file); second.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=0');
    first.exec('BEGIN IMMEDIATE'); assert.deepEqual(inspectDesignerSchema(first, migrations), { ok: true });
    assert.throws(() => second!.exec('BEGIN IMMEDIATE'), /locked|busy/i);
    assert.deepEqual(exerciseDesignerSchema(second, migrations), { ok: false, reason: 'lock_failed' });
    first.exec(candidate); first.exec('ROLLBACK'); assert.deepEqual(snapshot(first), before);
    second.exec('BEGIN IMMEDIATE; ROLLBACK');
    // A completed commit is durable: rollback after it cannot reverse a new role.
    first.exec('BEGIN IMMEDIATE'); first.exec(candidate); first.exec('COMMIT');
    first.exec("INSERT INTO roles VALUES ('designer-role','designer','[]')");
    first.exec('BEGIN IMMEDIATE; ROLLBACK');
    assert.ok(first.prepare("SELECT 1 FROM roles WHERE id='designer-role'").get()); assertHealthy(first);
  } finally { second?.close(); first.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('guarded laboratory exercise never commits and fails closed before touching unexpected schemas', () => {
  const db = new DatabaseSync(':memory:');
  try {
    populate(db); const before = snapshot(db);
    assert.deepEqual(exerciseDesignerSchema(db, migrations), { ok: true, committed: false });
    assert.equal(db.isTransaction, false); assert.deepEqual(snapshot(db), before); assertHealthy(db);
    assert.deepEqual(exerciseDesignerSchema(db, migrations), { ok: true, committed: false });
    assert.deepEqual(snapshot(db), before);
    db.exec('BEGIN');
    assert.deepEqual(exerciseDesignerSchema(db, migrations), { ok: false, reason: 'transaction_in_progress' });
    assert.equal(db.isTransaction, true); db.exec('ROLLBACK');
    db.exec('CREATE TABLE extra_schema(id TEXT)'); const altered = snapshot(db);
    assert.deepEqual(exerciseDesignerSchema(db, migrations), { ok: false, reason: 'preflight', preflightReason: 'schema_mismatch' });
    assert.equal(db.isTransaction, false); assert.deepEqual(snapshot(db), altered);
    db.exec('DROP TABLE extra_schema; PRAGMA foreign_keys=OFF');
    assert.deepEqual(exerciseDesignerSchema(db, migrations), { ok: false, reason: 'preflight', preflightReason: 'foreign_keys_disabled' });
    assert.deepEqual(snapshot(db), before);
  } finally { db.close(); }
});
