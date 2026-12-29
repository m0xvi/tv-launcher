import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { backup } from 'node:sqlite';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-startup-reset-'));
const filename = path.join(tmp, 'live.db');
process.env.DB_PATH = filename; process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'synthetic-startup-test-secret-0123456789';
process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-admin-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { createGenerationLabRouter } = await import('../experiments/designer-generation-router');
const source = { readCurrent: () => 'gen_11111111111111111111111111111111' };

// Test-only startup orchestration: NOT a reusable guard or production route.
// The test controls all listeners and intentionally uses one SQLite connection.
// It cannot prove fencing of other processes or prevent old code from starting.
function makeStartedApp() {
  const conn = db.getDb();
  conn.exec('BEGIN IMMEDIATE');
  try {
    if ((conn.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys !== 1) throw new Error('foreign keys off');
    conn.exec('DELETE FROM designer_lab_sessions');
    if ((conn.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as { n: number }).n !== 0 ||
        (conn.prepare('SELECT count(*) AS n FROM designer_lab_session_generations').get() as { n: number }).n !== 0 ||
        conn.prepare('PRAGMA foreign_key_check').all().length !== 0) throw new Error('cleanup failed');
    conn.exec('COMMIT');
  } catch (error) { if (conn.isTransaction) conn.exec('ROLLBACK'); throw error; }
  const app = express(); app.use('/lab', createGenerationLabRouter(source, async () => {}));
  return app;
}
async function listen(app: express.Express) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
async function close(server: Server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }

test('synthetic startup clears restored sessions before serving; failure blocks construction', async () => {
  let first: Server | undefined; let second: Server | undefined;
  try {
    const hotel = db.addProperty({ name: 'Synthetic', type: 'hotel' });
    const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'synthetic-manager-pass', role: 'manager', propertyId: hotel.id });
    const conn = db.getDb(); conn.exec('BEGIN IMMEDIATE');
    try {
      for (const file of ['designer-role-schema-candidate.sql', 'designer-session-schema-candidate.sql', 'designer-session-generation-candidate.sql']) conn.exec(fs.readFileSync(path.resolve('experiments', file), 'utf8'));
      conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]'); COMMIT");
    } catch (error) { if (conn.isTransaction) conn.exec('ROLLBACK'); throw error; }
    createDesignerAccount(manager.id, hotel.id, { email: 'designer@invalid.test', name: 'Designer', password: 'synthetic-designer-pass' });
    const login = (base: string) => fetch(`${base}/lab/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'designer@invalid.test', password: 'synthetic-designer-pass' }) });
    const view = (base: string, token: string) => fetch(`${base}/lab/view`, { headers: { Authorization: `Bearer ${token}` } });
    const initial = await listen(makeStartedApp()); first = initial.server;
    const login1 = await login(initial.base); assert.equal(login1.status, 200);
    const old = (await login1.json() as { token: string }).token;
    const snapshot = path.join(tmp, 'snapshot.db'); await backup(db.getDb(), snapshot);
    assert.equal((await fetch(`${initial.base}/lab/logout`, { method: 'POST', headers: { Authorization: `Bearer ${old}` } })).status, 204);
    await close(first); first = undefined; db.resetDbConnection();
    fs.rmSync(`${filename}-wal`, { force: true }); fs.rmSync(`${filename}-shm`, { force: true }); fs.copyFileSync(snapshot, filename);
    const restored = db.getDb();
    restored.exec('PRAGMA foreign_keys=OFF');
    assert.throws(() => makeStartedApp(), /foreign keys off/);
    assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as { n: number }).n, 1);
    restored.exec('PRAGMA foreign_keys=ON');
    restored.exec("CREATE TRIGGER reject_startup_reset BEFORE DELETE ON designer_lab_sessions BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
    assert.throws(() => makeStartedApp(), /synthetic failure/);
    assert.equal((restored.prepare('SELECT count(*) AS n FROM designer_lab_sessions').get() as { n: number }).n, 1);
    restored.exec('DROP TRIGGER reject_startup_reset');
    const recovered = await listen(makeStartedApp()); first = recovered.server;
    assert.equal((await view(recovered.base, old)).status, 401);
    const login2 = await login(recovered.base); assert.equal(login2.status, 200);
    const fresh = (await login2.json() as { token: string }).token;
    assert.equal((await view(recovered.base, fresh)).status, 200);
    // A second process starting with this design would log out existing users.
    const another = await listen(makeStartedApp()); second = another.server;
    assert.equal((await view(recovered.base, fresh)).status, 401);
  } finally {
    if (second) await close(second); if (first) await close(first);
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
