import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBackup, restoreBackup, verifyBackup } from '../scripts/backup-lib';
import { checkDesignerPilotCopy } from '../scripts/designer-pilot-copy-check';
import { prepareDesignerPilotRuntime } from '../server/designerPilotRuntime';

const migrations = path.resolve('db/migrations');
function database(file: string) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys=ON');
  return db;
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-rollout-rehearsal-'));
  const data = path.join(root, 'data'); const uploadsDir = path.join(data, 'uploads');
  const dbPath = path.join(data, 'hotel-tv.db'); const backupDir = path.join(root, 'backups');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, 'sample.txt'), 'before');
  const db = database(dbPath);
  try {
    db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
    for (const name of fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
      db.exec(fs.readFileSync(path.join(migrations, name), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(name, 'synthetic');
    }
    db.exec("INSERT INTO properties(id,updated_at) VALUES ('hotel','now'); INSERT INTO roles VALUES ('manager','manager','[]'); INSERT INTO users VALUES ('user','test@invalid.test','Test','manager','manager','hotel','hash',1,'now')");
  } finally { db.close(); }
  return { root, dbPath, uploadsDir, backupDir };
}

// All paths are newly created synthetic data; this is not a deployment or fencing mechanism.
test('isolated rehearsal: backup, staged migration, pilot restore invalidation, and pre-pilot rollback', () => {
  const f = fixture();
  try {
    const before = createBackup({ ...f, mediaIntegrity: true });
    assert.equal(before.manifest.missingMedia.length, 0);
    assert.equal(verifyBackup(before.dir, { requireMediaIntegrity: true }).format, 2);
    const stage = path.join(f.root, 'stage'); fs.mkdirSync(stage, { mode: 0o700 });
    fs.copyFileSync(path.join(before.dir, 'hotel-tv.db'), path.join(stage, 'source.db'));
    assert.deepEqual(checkDesignerPilotCopy(stage, migrations), { ok: true, sourceUnchanged: true, productionAuthorized: false });
    // Simulation only: no open handles or competing writers exist in this test.
    fs.copyFileSync(path.join(stage, 'pilot.db'), f.dbPath);
    const pilot = database(f.dbPath);
    try {
      const runtime = prepareDesignerPilotRuntime(f.dbPath, migrations, () => pilot);
      runtime.release();
      pilot.prepare('INSERT INTO designer_lab_sessions VALUES (?, ?, ?, ?, ?)').run('synthetic-token-hash', 'user', 'hotel', 1, 9999999999);
      pilot.prepare('INSERT INTO designer_lab_session_generations VALUES (?, ?)').run('synthetic-token-hash', 'synthetic-generation');
    } finally { pilot.close(); }
    const pilotBackup = createBackup({ ...f, backupDir: path.join(f.root, 'pilot-backups'), mediaIntegrity: true });
    assert.equal(pilotBackup.manifest.missingMedia.length, 0);
    // Restore an old pilot snapshot containing a session; startup must invalidate it.
    restoreBackup({ ...f, from: pilotBackup.dir, force: true, requireMediaIntegrity: true, now: new Date('2020-01-01T00:00:00Z') });
    const restored = database(f.dbPath);
    try {
      assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as { n: number }).n, 1);
      const runtime = prepareDesignerPilotRuntime(f.dbPath, migrations, () => restored);
      runtime.release();
      assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as { n: number }).n, 0);
      assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_session_generations').get() as { n: number }).n, 0);
    } finally { restored.close(); }
    fs.writeFileSync(path.join(f.uploadsDir, 'sample.txt'), 'after');
    restoreBackup({ ...f, from: before.dir, force: true, requireMediaIntegrity: true, now: new Date('2020-01-02T00:00:00Z') });
    assert.equal(fs.readFileSync(path.join(f.uploadsDir, 'sample.txt'), 'utf8'), 'before');
    const rolledBack = database(f.dbPath);
    try {
      assert.equal(rolledBack.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_lab_sessions'").get(), undefined);
      assert.equal(rolledBack.prepare('PRAGMA foreign_key_check').all().length, 0);
      assert.equal((rolledBack.prepare('PRAGMA integrity_check').get() as {integrity_check: string}).integrity_check, 'ok');
    } finally { rolledBack.close(); }
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('corrupt media backup blocks synthetic rollback before paths are moved', () => {
  const f = fixture();
  try {
    const backup = createBackup({ ...f, mediaIntegrity: true });
    fs.writeFileSync(path.join(backup.dir, 'uploads', 'sample.txt'), 'damaged');
    const dbBefore = fs.readFileSync(f.dbPath);
    assert.throws(() => restoreBackup({ ...f, from: backup.dir, force: true, requireMediaIntegrity: true }), /media inventory/);
    assert.deepEqual(fs.readFileSync(f.dbPath), dbBefore);
    assert.equal(fs.readFileSync(path.join(f.uploadsDir, 'sample.txt'), 'utf8'), 'before');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
