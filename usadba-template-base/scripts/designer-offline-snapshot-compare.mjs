import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

function hash(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const h = crypto.createHash('sha256');
    const chunk = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const count = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (!count) break;
      h.update(chunk.subarray(0, count));
    }
    return h.digest('hex');
  } finally { fs.closeSync(fd); }
}

/**
 * Caller must ensure there are no writers while the database and sidecars are copied.
 * The SQLite connection is opened on a private temporary copy, not on the input.
 * This byte comparison is a fail-closed check, not proof of fencing or provenance.
 */
export function compareOfflineSnapshot(input, snapshot, tempRoot = os.tmpdir()) {
  const scratch = fs.mkdtempSync(path.join(tempRoot, 'designer-snapshot-'));
  let db;
  try {
    const copy = path.join(scratch, 'database.db');
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      let stat;
      try { stat = fs.lstatSync(input + suffix); }
      catch (error) {
        if (suffix && error?.code === 'ENOENT') continue;
        throw error;
      }
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('unsafe input');
      fs.copyFileSync(input + suffix, copy + suffix, fs.constants.COPYFILE_EXCL);
    }
    db = new DatabaseSync(copy, { readOnly: true });
    const output = path.join(scratch, 'snapshot.db');
    db.prepare('VACUUM INTO ?').run(output);
    db.close(); db = undefined;
    return hash(output) === hash(snapshot);
  } finally {
    try { db?.close(); } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4 || !compareOfflineSnapshot(process.argv[2], process.argv[3])) throw new Error('not equal');
    console.log('База не изменилась после подготовки.');
  } catch {
    console.error('База изменилась или не удалось её проверить.');
    process.exitCode = 1;
  }
}
