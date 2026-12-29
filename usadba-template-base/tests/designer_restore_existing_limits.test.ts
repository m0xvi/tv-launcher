import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBackup, restoreBackup, verifyBackup } from '../scripts/backup-lib';

// Characterization only; tests unsafe cases with disposable files, never live data.
function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-restore-limits-'));
  const dbPath = path.join(tmp, 'data', 'hotel-tv.db');
  const uploadsDir = path.join(tmp, 'data', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=DELETE; CREATE TABLE marker(value TEXT); INSERT INTO marker VALUES ('snapshot');");
  db.close();
  fs.writeFileSync(path.join(uploadsDir, 'image.txt'), 'synthetic image');
  const backup = createBackup({ dbPath, uploadsDir, backupDir: path.join(tmp, 'backups') });
  return { tmp, dbPath, uploadsDir, backup };
}

test('restore does not refuse an already open SQLite connection', () => {
  const { tmp, dbPath, uploadsDir, backup } = fixture();
  let old: DatabaseSync | undefined;
  let restored: DatabaseSync | undefined;
  try {
    old = new DatabaseSync(dbPath);
    old.exec("UPDATE marker SET value='after snapshot';");
    // Deliberately unsafe experiment: do not replace an open database in practice.
    restoreBackup({ from: backup.dir, dbPath, uploadsDir, force: true });
    restored = new DatabaseSync(dbPath);
    assert.equal((old.prepare('SELECT value FROM marker').get() as {value: string}).value, 'after snapshot');
    assert.equal((restored.prepare('SELECT value FROM marker').get() as {value: string}).value, 'snapshot');
  } finally {
    restored?.close(); old?.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('backup verification does not detect a removed media file', () => {
  const { tmp, dbPath, uploadsDir, backup } = fixture();
  try {
    assert.equal(backup.manifest.uploadsFiles, 1);
    fs.rmSync(path.join(backup.dir, 'uploads', 'image.txt'));
    assert.equal(verifyBackup(backup.dir).uploadsFiles, 1, 'manifest count is returned but not checked');
    restoreBackup({ from: backup.dir, dbPath, uploadsDir, force: true });
    assert.equal(fs.existsSync(path.join(uploadsDir, 'image.txt')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
