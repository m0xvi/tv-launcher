/**
 * Isolated-worker building block, NOT an upload endpoint. Run only in a separately
 * confined worker with CPU/memory/process and temporary filesystem limits.
 * The caller supplies a trusted executable path, never a path from a request.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);
export const MAX_FONT_INPUT_BYTES = 4 * 1024 * 1024;
export const MAX_FONT_OUTPUT_BYTES = 8 * 1024 * 1024;
const INPUT_SIGNATURES = ['00010000', '4f54544f', '774f4646', '774f4632']; // sfnt, OTTO, WOFF, WOFF2
const OUTPUT_SIGNATURES = ['00010000', '4f54544f']; // OTS emits uncompressed sfnt

export type FontSanitizeResult =
  | { ok: true; data: Buffer; mime: 'font/ttf' | 'font/otf' }
  | { ok: false; reason: 'invalid' | 'busy' | 'failed' };

/** One job per instance; reject overload instead of accumulating unbounded buffers. */
export function createFontSanitizer(options: { executable: string; tempRoot?: string; timeoutMs?: number }) {
  if (!path.isAbsolute(options.executable)) throw new Error('An absolute trusted executable path is required');
  const timeout = options.timeoutMs ?? 10_000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 30_000) throw new Error('Invalid timeout');
  let busy = false;
  return async (input: Buffer): Promise<FontSanitizeResult> => {
    if (!Buffer.isBuffer(input) || input.length < 12 || input.length > MAX_FONT_INPUT_BYTES || !INPUT_SIGNATURES.includes(input.subarray(0, 4).toString('hex'))) return { ok: false, reason: 'invalid' };
    if (busy) return { ok: false, reason: 'busy' };
    busy = true;
    let dir: string | undefined;
    try {
      dir = await fs.mkdtemp(path.join(options.tempRoot ?? os.tmpdir(), 'hotel-font-'));
      const source = path.join(dir, 'input');
      const dest = path.join(dir, 'output');
      await fs.writeFile(source, input, { mode: 0o600, flag: 'wx' });
      // No shell, caller-supplied filenames, environment secrets, or diagnostic output returned.
      await execFileAsync(options.executable, [source, dest], { cwd: dir, env: { PATH: '/usr/bin:/bin', LANG: 'C' }, timeout, maxBuffer: 64 * 1024, windowsHide: true });
      const stat = await fs.lstat(dest);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 12 || stat.size > MAX_FONT_OUTPUT_BYTES) return { ok: false, reason: 'failed' };
      const data = await fs.readFile(dest);
      const signature = data.subarray(0, 4).toString('hex');
      if (data.length !== stat.size || !OUTPUT_SIGNATURES.includes(signature)) return { ok: false, reason: 'failed' };
      return { ok: true, data, mime: signature === '4f54544f' ? 'font/otf' : 'font/ttf' };
    } catch {
      return { ok: false, reason: 'failed' };
    } finally {
      if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      busy = false;
    }
  };
}
