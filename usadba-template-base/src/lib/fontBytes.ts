/** Reject unexpected or oversized responses before a font reaches a browser font parser. */
export async function readFontResponse(response: Response, signal: AbortSignal): Promise<ArrayBuffer | null> {
  const limit = 8 * 1024 * 1024;
  try {
    if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
    const type = response.headers.get('content-type');
    if (type !== 'font/ttf' && type !== 'font/otf') { await response.body.cancel(); return null; }
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > limit)) { await response.body.cancel(); return null; }
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit || signal.aborted) { await reader.cancel(); return null; }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    if (total < 12 || signal.aborted) return null;
    const out = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    const signature = [...out.subarray(0, 4)].map(n => n.toString(16).padStart(2, '0')).join('');
    if ((type === 'font/ttf' && signature !== '00010000') || (type === 'font/otf' && signature !== '4f54544f')) return null;
    return out.buffer;
  } catch { return null; }
}
