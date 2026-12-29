import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { checkDesignerPilotCopy } from '../scripts/designer-pilot-copy-check';

const migrations = path.resolve('db/migrations');
const hash = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-copy-check-')); const source = path.join(dir, 'source.db');
  const db = new DatabaseSync(source);
  try {
    db.exec('PRAGMA foreign_keys=ON');
    db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
    for (const name of fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
      db.exec(fs.readFileSync(path.join(migrations, name), 'utf8')); db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(name, 'fixture');
    }
    db.exec("INSERT INTO properties(id,updated_at) VALUES ('PRIVATE-HOTEL','now'); INSERT INTO roles VALUES ('manager','manager','[]'); INSERT INTO users VALUES ('PRIVATE-USER','private@invalid.test','PRIVATE-NAME','manager','manager','PRIVATE-HOTEL','PRIVATE-HASH',1,'then');");
  } finally { db.close(); }
  return { dir, source };
}

test('isolated check migrates only a fresh copy and never authorizes production', () => {
  const { dir, source } = fixture();
  try {
    const before = hash(source); const result = checkDesignerPilotCopy(dir, migrations);
    assert.deepEqual(result, { ok: true, sourceUnchanged: true, productionAuthorized: false });
    assert.equal(hash(source), before); assert.doesNotMatch(JSON.stringify(result), /PRIVATE|invalid\.test|\.db/);
    const src = new DatabaseSync(source, { readOnly: true }); const copy = new DatabaseSync(path.join(dir, 'pilot.db'), { readOnly: true });
    try {
      assert.equal(src.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_role_pilot_version'").get(), undefined);
      assert.ok(copy.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_role_pilot_version'").get());
      assert.equal((copy.prepare('PRAGMA integrity_check').get() as {integrity_check: string}).integrity_check, 'ok');
      assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { src.close(); copy.close(); }
    assert.deepEqual(checkDesignerPilotCopy(dir, migrations), { ok: false, reason: 'check_failed', productionAuthorized: false }, 'never overwrite existing output');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('unexpected schema, source sidecars, and unsafe files fail without changing the source', () => {
  const { dir, source } = fixture();
  try {
    const db = new DatabaseSync(source); db.exec('CREATE TABLE unexpected_private(secret TEXT)'); db.close(); const before = hash(source);
    assert.deepEqual(checkDesignerPilotCopy(dir, migrations), { ok: false, reason: 'preflight:schema_mismatch', productionAuthorized: false });
    assert.equal(hash(source), before); fs.unlinkSync(path.join(dir, 'pilot.db'));
    fs.writeFileSync(`${source}-wal`, '');
    assert.deepEqual(checkDesignerPilotCopy(dir, migrations), { ok: false, reason: 'check_failed', productionAuthorized: false });
    fs.unlinkSync(`${source}-wal`); fs.renameSync(source, path.join(dir, 'real.db')); fs.symlinkSync(path.join(dir, 'real.db'), source);
    assert.deepEqual(checkDesignerPilotCopy(dir, migrations), { ok: false, reason: 'check_failed', productionAuthorized: false });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
