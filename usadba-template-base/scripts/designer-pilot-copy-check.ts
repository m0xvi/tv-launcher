import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { applyDesignerRolePilot } from '../server/designerRoleMigrationPilot.js';
import { prepareDesignerPilotRuntime } from '../server/designerPilotRuntime.js';

/** Copy check only. Caller must provide an isolated private directory; this function
 * cannot prove provenance or stopping of production processes. No real restore. */
type Result = { ok: true; sourceUnchanged: true; productionAuthorized: false } | { ok: false; reason: string; productionAuthorized: false };
function hashFile(file: string): string {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const hash = crypto.createHash('sha256'); const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) { const n = fs.readSync(fd, buffer, 0, buffer.length, null); if (!n) break; hash.update(buffer.subarray(0, n)); }
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}
export function checkDesignerPilotCopy(directory: string, migrations: string): Result {
  let db: DatabaseSync | undefined; let runtime: ReturnType<typeof prepareDesignerPilotRuntime> | undefined;
  try {
    const root = fs.realpathSync(directory); const dir = fs.statSync(root);
    if (!dir.isDirectory() || (dir.mode & 0o077) !== 0) throw new Error('unsafe_directory');
    const source = path.join(root, 'source.db'); const destination = path.join(root, 'pilot.db');
    const src = fs.lstatSync(source);
    if (!src.isFile() || src.isSymbolicLink() || src.nlink !== 1) throw new Error('unsafe_source');
    for (const suffix of ['-wal', '-shm', '-journal']) {
      try { fs.lstatSync(source + suffix); throw new Error('unsafe_source'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    const before = hashFile(source);
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL); fs.chmodSync(destination, 0o600);
    db = new DatabaseSync(destination); db.exec('PRAGMA foreign_keys=ON');
    const result = applyDesignerRolePilot(db, migrations, { enabled: true, isolatedCopyConfirmed: true, includeSessionSchema: true });
    if (!result.ok) return { ok: false, reason: result.reason === 'preflight' ? `preflight:${result.preflightReason}` : result.reason, productionAuthorized: false };
    runtime = prepareDesignerPilotRuntime(destination, migrations, () => db!);
    runtime.release(); runtime = undefined; db.close(); db = undefined;
    if (hashFile(source) !== before) return { ok: false, reason: 'source_changed', productionAuthorized: false };
    return { ok: true, sourceUnchanged: true, productionAuthorized: false };
  } catch { return { ok: false, reason: 'check_failed', productionAuthorized: false }; }
  finally { runtime?.release(); try { if (db?.isTransaction) db.exec('ROLLBACK'); db?.close(); } catch { /* No private error details. */ } }
}

// The CLI has no paths or arbitrary SQL parameters. /check must be an isolated
// directory supplied by the caller; its source.db is never replaced or migrated.
const main = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (main) {
  const result: Result = process.argv.length === 3 && process.argv[2] === '--isolated-copy'
    ? checkDesignerPilotCopy('/check', path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../db/migrations'))
    : { ok: false, reason: 'invalid_arguments', productionAuthorized: false };
  process.stdout.write(`${JSON.stringify(result)}\n`); if (!result.ok) process.exitCode = 2;
}
