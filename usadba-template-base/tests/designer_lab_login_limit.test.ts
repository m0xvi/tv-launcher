import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-lab-limit-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-lab-limit-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-bootstrap-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { createGenerationLabRouter } = await import('../experiments/designer-generation-router');
const { createLabLoginLimiter } = await import('../experiments/designer-login-limiter');
const { reencodeUploadedImage } = await import('../server/images');
after(() => { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function serve(app: express.Express, run: (base: string) => Promise<void>) {
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); }
  finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
}

test('generation lab login rate limit ignores forged forwarded addresses, denies proxy trust and resets after its window', async () => {
  const hotel = db.addProperty({ name: 'Own', type: 'hotel' });
  const manager = db.createUser({ email: 'limiter-manager@invalid.test', name: 'Manager', password: 'manager-password-123', role: 'manager', propertyId: hotel.id });
  const conn = db.getDb(); conn.exec('BEGIN IMMEDIATE');
  try {
    for (const file of ['designer-role-schema-candidate.sql', 'designer-session-schema-candidate.sql', 'designer-session-generation-candidate.sql']) conn.exec(fs.readFileSync(path.resolve('experiments', file), 'utf8'));
    conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')"); conn.exec('COMMIT');
  } catch (error) { conn.exec('ROLLBACK'); throw error; }
  const designer = createDesignerAccount(manager.id, hotel.id, { email: 'limiter-designer@invalid.test', name: 'Designer', password: 'designer-password-123' });
  let now = 1000;
  const source = { readCurrent: () => 'gen_11111111111111111111111111111111' };
  const app = (proxy = false) => { const result = express(); result.set('trust proxy', proxy); result.use('/lab', createGenerationLabRouter(source, async () => {}, reencodeUploadedImage, () => now)); return result; };
  const request = (base: string, body: string, extra: Record<string, string> = {}, contentType = 'application/json') => fetch(`${base}/lab/login`, { method: 'POST', headers: { 'Content-Type': contentType, ...extra }, body });
  const credentials = (email: string, password: string) => JSON.stringify({ email, password });
  const correct = credentials(designer.email, 'designer-password-123');
  await serve(app(), async base => {
    assert.equal((await request(base, credentials(designer.email, 'wrong'))).status, 401);
    assert.equal((await request(base, credentials('unknown@invalid.test', 'wrong'))).status, 401);
    assert.equal((await request(base, '{')).status, 400, 'malformed input counts');
    assert.equal((await request(base, credentials(designer.email, 'wrong'), { 'X-Forwarded-For': '203.0.113.1' })).status, 401);
    assert.equal((await request(base, 'invalid', { 'X-Forwarded-For': '203.0.113.2' }, 'text/plain')).status, 400);
    const blocked = await request(base, correct, { 'X-Forwarded-For': '203.0.113.3' });
    assert.equal(blocked.status, 429); assert.equal(blocked.headers.get('retry-after'), '300'); assert.equal(blocked.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await blocked.json(), { error: 'Try again later' });
    assert.equal(Number((conn.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as { n: number }).n), 0);
    now += 299_999; assert.equal((await request(base, correct)).status, 429);
    now += 1; const valid = await request(base, correct); assert.equal(valid.status, 200);
    const { token } = await valid.json() as { token: string };
    assert.equal((await fetch(`${base}/lab/view`, { headers: { Authorization: `Bearer ${token}` } })).status, 200, 'other routes are not throttled by login limiter');
    now -= 1; assert.equal((await request(base, correct)).status, 503, 'clock regression fails closed');
    now += 1; assert.equal((await request(base, correct)).status, 200);
  });
  await serve(app(true), async base => {
    const result = await request(base, correct, { 'X-Forwarded-For': '203.0.113.10' });
    assert.equal(result.status, 503); assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), { error: 'Login unavailable' });
  });
  await serve(app(), async base => {
    assert.equal((await request(base, correct)).status, 200, 'new process/router has an independent limiter: not production-ready');
  });
});

test('in-memory lab limiter bounds distinct IP state and fails closed on unavailable clock', () => {
  let now = 1000; const limiter = createLabLoginLimiter(() => now);
  const run = (ip: string): number => {
    let code = 200;
    const req = { ip, app: { get: () => false } } as unknown as express.Request;
    const res = { setHeader: () => res, status: (value: number) => { code = value; return res; }, json: () => res } as unknown as express.Response;
    limiter(req, res, () => {}); return code;
  };
  for (let i = 0; i < 10_000; i++) assert.equal(run(`test-ip-${i}`), 200);
  assert.equal(run('overflow'), 503, 'capacity limit fails closed');
  now += 300_000; assert.equal(run('overflow'), 200, 'expired entries are pruned');
  const broken = createLabLoginLimiter(() => { throw new Error('unavailable'); });
  let status = 0;
  const res = { setHeader: () => res, status: (code: number) => { status = code; return res; }, json: () => res } as unknown as express.Response;
  broken({ ip: 'peer', app: { get: () => false } } as unknown as express.Request, res, () => { throw new Error('must not continue'); });
  assert.equal(status, 503);
});
