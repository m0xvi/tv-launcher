import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBackup, restoreBackup } from '../scripts/backup-lib';

// Fault injection on disposable synthetic files only. This does not run a server
// or prove that any real process has stopped; never use it as a restore procedure.
test('a copy failure after moving old data leaves a partial restore, not an automatic rollback', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-restore-fault-'));
  const dbPath = path.join(tmp, 'data', 'hotel-tv.db');
  const uploadsDir = path.join(tmp, 'data', 'uploads');
  const copy = fs.copyFileSync;
  try {
    fs.mkdirSync(uploadsDir, { recursive: true });
    const db = new DatabaseSync(dbPath);
    try { db.exec("CREATE TABLE marker (value TEXT); INSERT INTO marker VALUES ('snapshot');"); } finally { db.close(); }
    fs.writeFileSync(path.join(uploadsDir, 'sample.txt'), 'snapshot media');
    const backup = createBackup({ dbPath, uploadsDir, backupDir: path.join(tmp, 'backups') });
    const current = new DatabaseSync(dbPath);
    try { current.exec("UPDATE marker SET value='current';"); } finally { current.close(); }
    fs.writeFileSync(path.join(uploadsDir, 'sample.txt'), 'current media');
    const stamp = '20270101T000000Z';
    fs.copyFileSync = ((source: fs.PathLike, destination: fs.PathLike, mode?: number) => {
      if (String(destination) === dbPath) throw new Error('synthetic copy failure');
      return copy(source, destination, mode);
    }) as typeof fs.copyFileSync;
    assert.throws(() => restoreBackup({ from: backup.dir, dbPath, uploadsDir, force: true, now: new Date('2027-01-01T00:00:00Z') }), /synthetic copy failure/);
    assert.equal(fs.existsSync(dbPath), false);
    assert.equal(fs.existsSync(uploadsDir), false);
    const keptDb = new DatabaseSync(`${dbPath}.pre-restore-${stamp}`, { readOnly: true });
    try { assert.equal((keptDb.prepare('SELECT value FROM marker').get() as { value: string }).value, 'current'); }
    finally { keptDb.close(); }
    assert.equal(fs.readFileSync(`${uploadsDir}.pre-restore-${stamp}/sample.txt`, 'utf8'), 'current media');
  } finally {
    fs.copyFileSync = copy;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
