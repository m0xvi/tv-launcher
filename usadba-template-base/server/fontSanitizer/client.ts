import { MAX_FONT_INPUT_BYTES, MAX_FONT_OUTPUT_BYTES, type FontSanitizeResult } from './sanitize.js';

// Fixed internal service name: no URL supplied by administrators, HTTP clients or uploaded files.
export const FONT_WORKER_URL = 'http://font-worker:9081/sanitize';
const TOKEN = /^[0-9a-f]{64}$/;
export function fontWorkerConfigured(): boolean {
  return process.env.FONT_UPLOADS_ENABLED === '1' && TOKEN.test(process.env.FONT_WORKER_TOKEN ?? '');
}

/** Fail closed; never store the input when the worker is missing, slow or returns an invalid response. */
export async function requestSanitizedFont(data: Buffer, signal?: AbortSignal): Promise<FontSanitizeResult> {
  const token = process.env.FONT_WORKER_TOKEN ?? '';
  if (!fontWorkerConfigured() || !Buffer.isBuffer(data) || data.length < 12 || data.length > MAX_FONT_INPUT_BYTES) return { ok: false, reason: 'invalid' };
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) return { ok: false, reason: 'failed' };
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 15_000);
  try {
    const response = await fetch(FONT_WORKER_URL, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(data), redirect: 'error', signal: controller.signal,
    });
    if (!response.ok || !response.body) { await response.body?.cancel(); return { ok: false, reason: response.status === 422 ? 'invalid' : 'failed' }; }
    const mime = response.headers.get('content-type');
    if (mime !== 'font/ttf' && mime !== 'font/otf') { await response.body.cancel(); return { ok: false, reason: 'failed' }; }
    const sizeHeader = response.headers.get('content-length');
    if (sizeHeader !== null && (!/^\d+$/.test(sizeHeader) || !Number.isSafeInteger(Number(sizeHeader)) || Number(sizeHeader) > MAX_FONT_OUTPUT_BYTES)) {
      await response.body.cancel(); return { ok: false, reason: 'failed' };
    }
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_FONT_OUTPUT_BYTES) { await reader.cancel(); return { ok: false, reason: 'failed' }; }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const output = Buffer.concat(chunks, total);
    if (output.length < 12 || (mime === 'font/ttf' ? output.subarray(0, 4).toString('hex') !== '00010000' : output.subarray(0, 4).toString('hex') !== '4f54544f')) return { ok: false, reason: 'failed' };
    return { ok: true, mime, data: output };
  } catch { return { ok: false, reason: 'failed' }; }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
}
