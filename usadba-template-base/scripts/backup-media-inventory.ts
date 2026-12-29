import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Bounded inventory of a quiescent backup tree; not an authenticity or restore authorization check. */
type Entry = { path: string; bytes: number; sha256: string };
export type MediaInventory = { version: 1; files: Entry[] };
const MAX_FILES = 10_000;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
const MAX_DEPTH = 32;
const MAX_NAME_BYTES = 255;
const MAX_PATH_BYTES = 4096;

const invalid = () => { throw new Error('Media inventory unavailable'); };
function validName(name: string) {
  return name !== '.' && name !== '..' && name.length > 0 && !/[\\/\0]/.test(name) && Buffer.byteLength(name) <= MAX_NAME_BYTES;
}
function digest(file: string, before: fs.Stats): string {
  // O_NOFOLLOW protects the final component on supported Unix platforms. Parent
  // replacement, concurrent mutations and storage trust require stronger controls.
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const initial = fs.fstatSync(fd);
    if (!initial.isFile() || initial.dev !== before.dev || initial.ino !== before.ino || initial.size !== before.size || initial.mtimeMs !== before.mtimeMs) return invalid();
    const hash = crypto.createHash('sha256'); const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytes = 0;
    for (;;) {
      const n = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!n) break;
      bytes += n;
      if (bytes > MAX_FILE_BYTES || bytes > initial.size) return invalid();
      hash.update(buffer.subarray(0, n));
    }
    const after = fs.fstatSync(fd);
    if (bytes !== initial.size || after.size !== initial.size || after.mtimeMs !== initial.mtimeMs || after.ctimeMs !== initial.ctimeMs) return invalid();
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

/** Inventory a quiescent backup directory. Paths and hashes are private metadata. */
export function makeMediaInventory(root: string): MediaInventory {
  const files: Entry[] = []; let total = 0; let entries = 0;
  const visit = (folder: string, parts: string[]) => {
    if (parts.length > MAX_DEPTH || !fs.lstatSync(folder).isDirectory()) return invalid();
    for (const name of fs.readdirSync(folder).sort()) {
      if (++entries > MAX_FILES || !validName(name)) return invalid();
      const next = [...parts, name]; const rel = next.join('/');
      if (Buffer.byteLength(rel) > MAX_PATH_BYTES) return invalid();
      const full = path.join(folder, name); const stat = fs.lstatSync(full);
      if (stat.isDirectory()) { visit(full, next); continue; }
      if (!stat.isFile() || next.length > MAX_DEPTH || files.length >= MAX_FILES || stat.size > MAX_FILE_BYTES) return invalid();
      total += stat.size; if (total > MAX_TOTAL_BYTES) return invalid();
      files.push({ path: rel, bytes: stat.size, sha256: digest(full, stat) });
    }
  };
  try { visit(root, []); files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0); return { version: 1, files }; }
  catch { return invalid(); }
}

/** Comparison is not proof of authenticity, snapshot consistency or authorization. */
export function compareMediaInventory(root: string, expected: unknown): { matches: boolean; restoreAuthorized: false } {
  try {
    if (!expected || typeof expected !== 'object' || Array.isArray(expected)) return { matches: false, restoreAuthorized: false };
    const obj = expected as Record<string, unknown>;
    if (obj.version !== 1 || Object.keys(obj).sort().join(',') !== 'files,version' || !Array.isArray(obj.files) || obj.files.length > MAX_FILES) return { matches: false, restoreAuthorized: false };
    const expectedFiles = obj.files;
    const actual = makeMediaInventory(root);
    if (actual.files.length !== expectedFiles.length) return { matches: false, restoreAuthorized: false };
    const matches = actual.files.every((file, index) => {
      const candidate = expectedFiles[index] as unknown;
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
      const value = candidate as Record<string, unknown>;
      return Object.keys(value).sort().join(',') === 'bytes,path,sha256' && value.path === file.path && value.bytes === file.bytes && value.sha256 === file.sha256;
    });
    return { matches, restoreAuthorized: false };
  } catch { return { matches: false, restoreAuthorized: false }; }
}
