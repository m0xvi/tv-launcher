import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const script = path.resolve('scripts/designer-offline-snapshot-compare.mjs');
function run(db: string, snapshot: string, tmp: string) {
  return spawnSync(process.execPath, ['--no-warnings', script, db, snapshot], {
    encoding: 'utf8', env: { ...process.env, TMPDIR: tmp }, timeout: 10000,
  });
}

test('comparison reads a disposable copy, supports WAL and refuses changed data', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-snapshot-test-'));
  const dbFile = path.join(tmp, 'input.db'); const snapshot = path.join(tmp, 'source.db');
  const db = new DatabaseSync(dbFile);
  try {
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE t(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO t VALUES (1, \'before\')');
    db.prepare('VACUUM INTO ?').run(snapshot);
    const original = fs.readFileSync(dbFile);
    const ok = run(dbFile, snapshot, tmp);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /База не изменилась/);
    assert.deepEqual(fs.readFileSync(dbFile), original);
    assert.equal(fs.readdirSync(tmp).some(name => name.startsWith('designer-snapshot-')), false);
    db.exec("UPDATE t SET value = 'after' WHERE id=1");
    const changed = run(dbFile, snapshot, tmp);
    assert.equal(changed.status, 1);
    assert.match(changed.stderr, /База изменилась/);
    assert.doesNotMatch(changed.stderr, /before|after|input\.db/);
  } finally { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('comparison refuses a symlink input or sidecar without changing the source', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-snapshot-test-'));
  const dbFile = path.join(tmp, 'input.db'); const snapshot = path.join(tmp, 'source.db');
  try {
    const db = new DatabaseSync(dbFile);
    try { db.exec('CREATE TABLE t(id INTEGER)'); db.prepare('VACUUM INTO ?').run(snapshot); }
    finally { db.close(); }
    const before = fs.readFileSync(dbFile);
    const symlink = path.join(tmp, 'link.db'); fs.symlinkSync(dbFile, symlink);
    assert.equal(run(symlink, snapshot, tmp).status, 1);
    fs.symlinkSync(snapshot, `${dbFile}-wal`);
    assert.equal(run(dbFile, snapshot, tmp).status, 1);
    assert.deepEqual(fs.readFileSync(dbFile), before);
    assert.equal(fs.readdirSync(tmp).some(name => name.startsWith('designer-snapshot-')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
