import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-pilot-process-'));
const file = path.join(tmp, 'test.db');
process.env.DB_PATH = file; process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'synthetic-pilot-process-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-admin-password';
const db = await import('../server/db');
const { applyDesignerRolePilot } = await import('../server/designerRoleMigrationPilot');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { issueGenerationLabSession } = await import('../experiments/designer-session-generation');
async function reservePort() {
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = (socket.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => socket.close(() => resolve())); return port;
}
async function stopped(child: ChildProcess) {
  if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
}
function waitReady(child: ChildProcess) {
  return new Promise<void>((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error('startup timeout')), 12_000);
    child.stdout!.on('data', chunk => { output += chunk.toString(); if (output.includes('API listening')) { clearTimeout(timeout); resolve(); } });
    child.stderr!.resume(); child.once('exit', () => { clearTimeout(timeout); reject(new Error('startup failed')); });
  });
}

test('explicit pilot startup serves synthetic requests, invalidates old sessions and refuses a second process', { timeout: 30_000 }, async () => {
  let child: ChildProcess | undefined; let duplicate: ChildProcess | undefined;
  try {
    const hotel = db.addProperty({ name: 'Synthetic Hotel', type: 'hotel' });
    const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'synthetic-manager-password', role: 'manager', propertyId: hotel.id });
    const conn = db.getDb();
    assert.deepEqual(applyDesignerRolePilot(conn, path.resolve('db/migrations'), { enabled: true, isolatedCopyConfirmed: true, includeSessionSchema: true }), { ok: true, committed: true });
    const designer = createDesignerAccount(manager.id, hotel.id, { email: 'designer@invalid.test', name: 'Designer', password: 'synthetic-designer-password' });
    conn.exec('BEGIN IMMEDIATE'); let stale: string;
    try { stale = issueGenerationLabSession(conn, { readCurrent: () => 'gen_11111111111111111111111111111111' }, designer.id); conn.exec('COMMIT'); }
    catch (error) { if (conn.isTransaction) conn.exec('ROLLBACK'); throw error; }
    db.resetDbConnection();
    const port = await reservePort();
    const env = { ...process.env, NODE_ENV: 'test', PORT: String(port), DESIGNER_PILOT_ENABLED: '1', DESIGNER_REVIEW_ONLY: '0', TRUST_PROXY: '' };
    const start = () => spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
    child = start(); await waitReady(child);
    const base = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
    assert.equal((await fetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${stale}` } })).status, 401);
    const login = await fetch(`${base}/api/designer/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'designer@invalid.test', password: 'synthetic-designer-password' }) });
    assert.equal(login.status, 200); const token = (await login.json() as {token: string}).token;
    assert.equal((await fetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    duplicate = start(); duplicate.stdout!.resume(); duplicate.stderr!.resume();
    const [code] = await once(duplicate, 'exit'); assert.notEqual(code, 0);
    duplicate = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: process.cwd(), env: { ...env, DESIGNER_PILOT_ENABLED: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
    duplicate.stdout!.resume(); duplicate.stderr!.resume();
    const [offCode] = await once(duplicate, 'exit'); assert.notEqual(offCode, 0, 'new ordinary process also refuses an existing pilot lock');
    assert.equal((await fetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    await stopped(child); child = undefined;
    assert.equal(fs.existsSync(`${file}.designer-pilot.lock`), false, 'normal SIGTERM releases the pilot lock');
    child = start(); await waitReady(child);
    assert.equal((await fetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${token}` } })).status, 401, 'restart revokes the previous session');
    await stopped(child); child = undefined;
    const startReview = () => spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: process.cwd(), env: { ...env, DESIGNER_REVIEW_ONLY: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    child = startReview(); await waitReady(child);
    assert.deepEqual(await (await fetch(`${base}/api/designer/mode`)).json(), { reviewOnly: true });
    const reviewLogin = await fetch(`${base}/api/designer/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'designer@invalid.test', password: 'synthetic-designer-password' }) });
    assert.equal(reviewLogin.status, 200); const reviewToken = (await reviewLogin.json() as {token: string}).token;
    assert.equal((await fetch(`${base}/api/designer/drafts`, { headers: { Authorization: `Bearer ${reviewToken}` } })).status, 200);
    assert.equal((await fetch(`${base}/api/designer/view`, { method: 'PUT', headers: { Authorization: `Bearer ${reviewToken}`, 'Content-Type': 'application/json' }, body: '{}' })).status, 404);
    await stopped(child); child = undefined;
    duplicate = start(); duplicate.stdout!.resume(); duplicate.stderr!.resume();
    const [legacyCode] = await once(duplicate, 'exit'); assert.notEqual(legacyCode, 0, 'review database cannot restart with direct designer writes');
    const startScenes = () => spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: process.cwd(), env: { ...env, DESIGNER_REVIEW_ONLY: '1', DESIGNER_SCENES_ENABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    child = startScenes(); await waitReady(child);
    const sceneLogin = await fetch(`${base}/api/designer/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'designer@invalid.test', password: 'synthetic-designer-password' }) });
    assert.equal(sceneLogin.status, 200); const sceneToken = (await sceneLogin.json() as {token: string}).token;
    assert.deepEqual(await (await fetch(`${base}/api/designer/published-scenes`, { headers: { Authorization: `Bearer ${sceneToken}` } })).json(), { enabled: true, scenes: {} });
    await stopped(child); child = undefined;
    child = startReview(); await waitReady(child);
    child.kill('SIGKILL'); await once(child, 'exit'); child = undefined;
    assert.equal(fs.existsSync(`${file}.designer-pilot.lock`), true, 'a crash leaves the lock for operator review');
    duplicate = start(); duplicate.stdout!.resume(); duplicate.stderr!.resume();
    const [restartCode] = await once(duplicate, 'exit'); assert.notEqual(restartCode, 0);
  } finally {
    if (duplicate) await stopped(duplicate); if (child) await stopped(child);
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
