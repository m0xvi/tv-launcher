import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { MAX_FONT_INPUT_BYTES, type FontSanitizeResult } from './sanitize.ts';

type Sanitize = (input: Buffer) => Promise<FontSanitizeResult>;
const TOKEN = /^[0-9a-f]{64}$/;

/** Private, single-flight transport for the separately confined sanitizer, not a public upload API. */
export function createFontWorker(token: string, sanitize: Sanitize) {
  if (!TOKEN.test(token)) throw new Error('FONT_WORKER_TOKEN must be 64 lowercase hexadecimal characters');
  const expected = Buffer.from(token, 'ascii');
  let busy = false;
  const reply = (res: ServerResponse, status: number, body: string) => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'close' });
    res.end(body);
  };
  const server = createServer((req, res) => {
    // A disconnected or malformed peer must not terminate the worker.
    req.on('error', () => {});
    const auth = req.headers.authorization ?? '';
    const raw = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const supplied = Buffer.from(raw, 'ascii');
    if (!TOKEN.test(raw) || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { reply(res, 401, 'Unauthorized'); req.resume(); return; }
    if (req.method !== 'POST' || req.url !== '/sanitize') { reply(res, 404, 'Not found'); req.resume(); return; }
    if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['content-encoding']) { reply(res, 415, 'Unsupported content'); req.resume(); return; }
    const length = req.headers['content-length'];
    if (length !== undefined && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > MAX_FONT_INPUT_BYTES)) { reply(res, 413, 'Too large'); req.resume(); return; }
    if (busy) { reply(res, 503, 'Busy'); req.resume(); return; }
    busy = true;
    void processRequest(req, res).finally(() => { busy = false; });
  });
  async function processRequest(req: IncomingMessage, res: ServerResponse) {
    try {
      const data = await readBody(req);
      if (data === null) { reply(res, 413, 'Invalid or oversized body'); return; }
      const result = await sanitize(data);
      if (!result.ok) { reply(res, result.reason === 'invalid' ? 422 : 503, 'Unable to sanitize font'); return; }
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(200, { 'Content-Type': result.mime, 'Content-Length': result.data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'close' });
      res.end(result.data);
    } catch { reply(res, 500, 'Worker failed'); }
  }
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.maxHeadersCount = 32;
  server.maxConnections = 16;
  return server;
}

/** Absolute deadline and byte bound apply to chunked bodies too. */
function readBody(req: IncomingMessage): Promise<Buffer | null> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (result: Buffer | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req.removeListener('data', data);
      req.removeListener('end', end);
      req.removeListener('error', fail);
      req.removeListener('aborted', fail);
      if (result === null) req.resume();
      resolve(result);
    };
    const data = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_FONT_INPUT_BYTES) { finish(null); return; }
      chunks.push(chunk);
    };
    const end = () => finish(Buffer.concat(chunks, size));
    const fail = () => finish(null);
    const timer = setTimeout(fail, 10_000);
    req.on('data', data); req.once('end', end); req.once('error', fail); req.once('aborted', fail);
  });
}
