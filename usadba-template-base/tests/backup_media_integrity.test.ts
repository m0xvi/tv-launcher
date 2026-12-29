import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBackup, restoreBackup, verifyBackup } from '../scripts/backup-lib';

function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-media-v2-'));
  const dbPath = path.join(tmp, 'data', 'hotel-tv.db'); const uploadsDir = path.join(tmp, 'data', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = new DatabaseSync(dbPath); try { db.exec("CREATE TABLE marker(value TEXT); INSERT INTO marker VALUES ('original')"); } finally { db.close(); }
  fs.writeFileSync(path.join(uploadsDir, 'media.txt'), 'abc');
  return { tmp, dbPath, uploadsDir, backupDir: path.join(tmp, 'backups') };
}

test('opt-in inventory detects damage before restore moves live data', () => {
  const f = fixture();
  try {
    const backup = createBackup({ ...f, mediaIntegrity: true });
    assert.equal(backup.manifest.format, 2);
    assert.equal(verifyBackup(backup.dir, { requireMediaIntegrity: true }).format, 2);
    const originalDb = fs.readFileSync(f.dbPath);
    const stored = path.join(backup.dir, 'uploads', 'media.txt');
    fs.writeFileSync(stored, 'ABC');
    assert.throws(() => restoreBackup({ ...f, from: backup.dir, force: true, requireMediaIntegrity: true }), /media inventory/);
    assert.deepEqual(fs.readFileSync(f.dbPath), originalDb);
    assert.equal(fs.readFileSync(path.join(f.uploadsDir, 'media.txt'), 'utf8'), 'abc');
    fs.writeFileSync(stored, 'abc');
    fs.writeFileSync(path.join(backup.dir, 'uploads', 'extra'), '');
    assert.throws(() => verifyBackup(backup.dir), /media inventory/);
    fs.unlinkSync(path.join(backup.dir, 'uploads', 'extra')); fs.unlinkSync(stored);
    assert.throws(() => verifyBackup(backup.dir), /media inventory/);
  } finally { fs.rmSync(f.tmp, { recursive: true, force: true }); }
});

test('an intact opt-in backup restores its database and media', () => {
  const f = fixture();
  try {
    const backup = createBackup({ ...f, mediaIntegrity: true });
    const db = new DatabaseSync(f.dbPath);
    try { db.exec("UPDATE marker SET value='changed'"); } finally { db.close(); }
    fs.writeFileSync(path.join(f.uploadsDir, 'media.txt'), 'xyz');
    const restored = restoreBackup({ ...f, from: backup.dir, force: true, requireMediaIntegrity: true });
    assert.equal(restored.manifest.format, 2);
    const check = new DatabaseSync(f.dbPath, { readOnly: true });
    try { assert.equal((check.prepare('SELECT value FROM marker').get() as {value: string}).value, 'original'); } finally { check.close(); }
    assert.equal(fs.readFileSync(path.join(f.uploadsDir, 'media.txt'), 'utf8'), 'abc');
  } finally { fs.rmSync(f.tmp, { recursive: true, force: true }); }
});

test('legacy backup remains readable but fails when media inventory is required', () => {
  const f = fixture();
  try {
    const legacy = createBackup(f);
    assert.equal(legacy.manifest.format, 1);
    assert.equal(verifyBackup(legacy.dir).format, 1);
    assert.throws(() => verifyBackup(legacy.dir, { requireMediaIntegrity: true }), /does not include media integrity/);
    assert.throws(() => restoreBackup({ ...f, from: legacy.dir, force: true, requireMediaIntegrity: true }), /does not include media integrity/);
    assert.ok(fs.existsSync(f.dbPath));
    const manifestPath = path.join(legacy.dir, 'manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify({ ...legacy.manifest, format: 3 }));
    assert.throws(() => verifyBackup(legacy.dir), /Unsupported backup format/);
  } finally { fs.rmSync(f.tmp, { recursive: true, force: true }); }
});

test('opt-in backup refuses symlinks rather than inventorying a target outside uploads', () => {
  const f = fixture();
  try {
    fs.symlinkSync(f.dbPath, path.join(f.uploadsDir, 'link'));
    assert.throws(() => createBackup({ ...f, mediaIntegrity: true }), /Media inventory unavailable/);
    assert.equal(fs.readdirSync(f.backupDir).some(name => !name.endsWith('.partial')), false);
  } finally { fs.rmSync(f.tmp, { recursive: true, force: true }); }
});

test('opt-in missing-media guard rejects absent or falsified missing-media reports before restore', () => {
  const f = fixture();
  try {
    const db = new DatabaseSync(f.dbPath);
    try { db.exec("CREATE TABLE media_assets(filename TEXT NOT NULL, deleted_at TEXT); INSERT INTO media_assets VALUES ('missing.jpg', NULL)"); }
    finally { db.close(); }
    const backup = createBackup({ ...f, mediaIntegrity: true });
    assert.equal(backup.manifest.missingMedia.length, 1);
    assert.equal(verifyBackup(backup.dir).format, 2); // opt-in: old behavior remains
    const guard = { requireMediaIntegrity: true, requireNoMissingMedia: true };
    assert.throws(() => verifyBackup(backup.dir, guard), /missing media/);
    const manifestFile = path.join(backup.dir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    delete manifest.missingMedia;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    assert.throws(() => verifyBackup(backup.dir, guard), /missing.media/);
    manifest.missingMedia = [];
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    assert.throws(() => verifyBackup(backup.dir, guard), /missing media/);
    const before = fs.readFileSync(f.dbPath);
    assert.throws(() => restoreBackup({ ...f, from: backup.dir, force: true, ...guard }), /missing media/);
    assert.deepEqual(fs.readFileSync(f.dbPath), before);
    assert.equal(fs.readFileSync(path.join(f.uploadsDir, 'media.txt'), 'utf8'), 'abc');
  } finally { fs.rmSync(f.tmp, { recursive: true, force: true }); }
});

test('missing-media guard rejects references outside the media directory', () => {
  const f = fixture();
  try {
    const db = new DatabaseSync(f.dbPath);
    try { db.exec("CREATE TABLE media_assets(filename TEXT NOT NULL, deleted_at TEXT); INSERT INTO media_assets VALUES ('../hotel-tv.db', NULL)"); }
    finally { db.close(); }
    const backup = createBackup({ ...f, mediaIntegrity: true });
    assert.throws(() => verifyBackup(backup.dir, { requireMediaIntegrity: true, requireNoMissingMedia: true }), /invalid media reference/);
  } finally { fs.rmSync(f.tmp, { recursive: true, force: true }); }
});
