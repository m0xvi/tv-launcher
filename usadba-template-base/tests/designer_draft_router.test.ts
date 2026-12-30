import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-drafts-api-'));
process.env.DB_PATH = path.join(dir, 'test.db'); process.env.UPLOADS_DIR = path.join(dir, 'uploads');
process.env.JWT_SECRET = 'synthetic-drafts-api-secret-123456789'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-drafts-bootstrap-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { DESIGNER_DRAFT_SCHEMA } = await import('../server/designerDraftTemplates');
const { issueGenerationLabSession, verifyGenerationLabSession } = await import('../experiments/designer-session-generation');
const { createDesignerDraftRouter } = await import('../experiments/designer-draft-router');
const { createDesignerDraftAdminRouter } = await import('../experiments/designer-draft-admin-router');
const { issueUserToken } = await import('../server/auth');

test('candidate drafts API uses live scoped sessions and never publishes changes', async () => {
  const a = db.addProperty({ name: 'Hotel A', type: 'hotel' }); const b = db.addProperty({ name: 'Hotel B', type: 'hotel' });
  const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'test-password-123', role: 'manager', propertyId: a.id });
  const managerB = db.createUser({ email: 'manager-b@invalid.test', name: 'Manager B', password: 'test-password-123', role: 'manager', propertyId: b.id });
  const conn = db.getDb();
  conn.exec('BEGIN IMMEDIATE');
  for (const name of ['designer-role-schema-candidate.sql', 'designer-session-schema-candidate.sql', 'designer-session-generation-candidate.sql']) conn.exec(fs.readFileSync(path.join('experiments', name), 'utf8'));
  conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')"); conn.exec(DESIGNER_DRAFT_SCHEMA); conn.exec('COMMIT');
  const one = createDesignerAccount(manager.id, a.id, { email: 'one@invalid.test', name: 'One', password: 'test-password-123' });
  const two = createDesignerAccount(managerB.id, b.id, { email: 'two@invalid.test', name: 'Two', password: 'test-password-123' });
  const source = { readCurrent: () => 'gen_11111111111111111111111111111111' };
  const makeToken = (id: string) => { conn.exec('BEGIN IMMEDIATE'); try { const token = issueGenerationLabSession(conn, source, id); conn.exec('COMMIT'); return token; } catch (e) { conn.exec('ROLLBACK'); throw e; } };
  const tokenA = makeToken(one.id), tokenB = makeToken(two.id);
  const verify = (_db: typeof conn, token: string) => {
    if (conn.isTransaction) return verifyGenerationLabSession(conn, source, token);
    conn.exec('BEGIN'); try { const result = verifyGenerationLabSession(conn, source, token); conn.exec('COMMIT'); return result; } catch { if (conn.isTransaction) conn.exec('ROLLBACK'); return null; }
  };
  const events: string[] = [];
  const app = express(); app.use('/api/designer', createDesignerDraftRouter(verify));
  app.use('/api/admin', createDesignerDraftAdminRouter(async propertyId => { assert.equal(conn.isTransaction, false); events.push(propertyId); }));
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/designer/drafts`;
  const request = (token: string, method: string, suffix = '', body?: unknown) => fetch(url + suffix, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await request(tokenA, 'POST', '', { name: 'X', content: { wifiPassword: 'no' } })).status, 400);
    assert.equal((await request(tokenA, 'POST', '', { name: 'X', content: { name: 'New' }, propertyId: b.id })).status, 400);
    const response = await request(tokenA, 'POST', '', { name: 'Draft', content: { name: 'New A' } });
    assert.equal(response.status, 201); const created = await response.json() as { id: string; revision: number; baseline: {name: string} };
    assert.equal(created.baseline.name, 'Hotel A');
    assert.equal(db.getPropertyById(a.id)!.name, 'Hotel A');
    assert.equal((await request(tokenB, 'PUT', `/${created.id}`, { revision: 1, name: 'X', content: { name: 'New B' } })).status, 404);
    assert.equal((await request(tokenA, 'PUT', `/${created.id}`, { revision: 1, name: 'Draft 2', content: { name: 'New A2', subtitle: 'New subtitle' } })).status, 200);
    assert.equal((await request(tokenA, 'PUT', `/${created.id}`, { revision: 1, name: 'Stale', content: { name: 'New' } })).status, 409);
    const submit = await request(tokenA, 'POST', `/${created.id}/submit`, { revision: 2 }); assert.equal(submit.status, 200);
    assert.equal((await submit.json() as { status: string }).status, 'submitted');
    assert.equal((await request(tokenA, 'DELETE', `/${created.id}`, { revision: 3 })).status, 409);
    assert.equal(db.getPropertyById(a.id)!.name, 'Hotel A'); assert.equal(db.getPropertyById(b.id)!.name, 'Hotel B');
    const adminPath = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/properties/${a.id}/designer-drafts`;
    const review = (token: string, action: string, revision: number) => fetch(`${adminPath}/${created.id}/${action}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ revision }) });
    assert.equal((await fetch(adminPath, { headers: { Authorization: `Bearer ${issueUserToken(managerB)}` } })).status, 403);
    assert.equal((await review(issueUserToken(managerB), 'approve', 3)).status, 403);
    assert.equal((await review(tokenA, 'approve', 3)).status, 403);
    db.updateProperty(a.id, { name: 'External change' });
    assert.equal((await review(issueUserToken(manager), 'approve', 3)).status, 409);
    assert.deepEqual(events, []);
    db.updateProperty(a.id, { name: 'Hotel A' });
    const approved = await review(issueUserToken(manager), 'approve', 3); assert.equal(approved.status, 200);
    assert.equal((await approved.json() as {liveUpdate: string}).liveUpdate, 'requested');
    assert.equal(db.getPropertyById(a.id)!.name, 'New A2');
    assert.equal(db.getPropertyById(a.id)!.subtitle, 'New subtitle');
    assert.deepEqual(events, [a.id]);
    assert.equal((await review(issueUserToken(manager), 'approve', 3)).status, 409);
    conn.prepare('UPDATE users SET is_active=0 WHERE id=?').run(one.id);
    assert.equal((await request(tokenA, 'GET')).status, 401);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
