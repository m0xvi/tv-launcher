import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

// Demonstration only: synthetic files, no server code and no restore procedure.
// Renaming a live SQLite database is unsafe and must not be used for recovery.
test('on this filesystem, an open SQLite connection can keep reading the old file after replacement', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-restore-handles-'));
  const live = path.join(directory, 'live.sqlite');
  const backup = path.join(directory, 'backup.sqlite');
  const displaced = path.join(directory, 'displaced.sqlite');
  let oldConnection: DatabaseSync | undefined;
  let newConnection: DatabaseSync | undefined;
  try {
    oldConnection = new DatabaseSync(live);
    oldConnection.exec("PRAGMA journal_mode=DELETE; CREATE TABLE sample (value TEXT NOT NULL); INSERT INTO sample VALUES ('current');");
    const snapshot = new DatabaseSync(backup);
    try { snapshot.exec("PRAGMA journal_mode=DELETE; CREATE TABLE sample (value TEXT NOT NULL); INSERT INTO sample VALUES ('backup');"); }
    finally { snapshot.close(); }
    fs.renameSync(live, displaced);
    fs.renameSync(backup, live);
    newConnection = new DatabaseSync(live);
    assert.deepEqual((oldConnection.prepare('SELECT value FROM sample ORDER BY rowid').all() as Array<{value: string}>).map(row => row.value), ['current']);
    assert.deepEqual((newConnection.prepare('SELECT value FROM sample ORDER BY rowid').all() as Array<{value: string}>).map(row => row.value), ['backup']);
  } finally {
    newConnection?.close(); oldConnection?.close(); fs.rmSync(directory, { recursive: true, force: true });
  }
});
