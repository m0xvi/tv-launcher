import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-login-'));
process.env.DB_PATH = path.join(tmp, 'test.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-login-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-login-bootstrap-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { createDesignerLoginRouter } = await import('../server/designerLoginRouter');
const { createDesignerRouter } = await import('../server/designerRouter');
const { createDesignerMediaRouter } = await import('../server/designerMediaRouter');
const { saveDesignerTextPatch, DesignerSaveForbidden } = await import('../server/designerSave');
const { readDesignerImageSelection, selectDesignerImage, DesignerImageDenied } = await import('../server/designerImageSelection');
const { createApp } = await import('../server/index');
after(() => { db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function serve(app: express.Express, run: (base: string) => Promise<void>) {
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); }
  finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
}
const body = (email: string, password: string) => JSON.stringify({ email, password });
const request = (base: string, data: string, headers: Record<string, string> = { 'Content-Type': 'application/json' }) => fetch(`${base}/api/designer/auth/login`, { method: 'POST', headers, body: data });
function app() { const result = express(); result.use('/api/designer/auth', createDesignerLoginRouter()); result.use('/api/designer', express.json(), createDesignerRouter(async () => {}), createDesignerMediaRouter()); return result; }

test('unmounted designer login enforces credentials and scope, returns no hotel data, and works only in the test router', async () => {
  const hotel = db.addProperty({ name: 'Own', type: 'hotel' }); const foreign = db.addProperty({ name: 'Foreign', type: 'hotel' });
  db.updateProperty(hotel.id, { wifiPassword: 'PRIVATE-WIFI', whatsappContact: 'PRIVATE-CONTACT' });
  const manager = db.createUser({ email: 'manager-login@invalid.test', name: 'Manager', password: 'manager-password-123', role: 'manager', propertyId: hotel.id });
  const conn = db.getDb(); conn.exec('BEGIN IMMEDIATE');
  try { conn.exec(fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8')); conn.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')"); conn.exec('COMMIT'); }
  catch (error) { conn.exec('ROLLBACK'); throw error; }
  const designer = createDesignerAccount(manager.id, hotel.id, { email: 'designer-login@invalid.test', name: 'Designer', password: 'designer-password-123' });
  let sessionToken = '';
  await serve(app(), async base => {
      for (const credentials of [body(designer.email, 'wrong-password'), body('unknown@invalid.test', 'designer-password-123'), body(manager.email, 'manager-password-123')]) {
        const response = await request(base, credentials); assert.equal(response.status, 401); assert.deepEqual(await response.json(), { error: 'Invalid email or password' });
      }
      const ok = await request(base, body(designer.email, 'designer-password-123'));
      assert.equal(ok.status, 200); assert.equal(ok.headers.get('cache-control'), 'no-store');
      const data = await ok.json() as { token: string }; assert.deepEqual(Object.keys(data), ['token']); assert.ok(data.token); sessionToken = data.token;
      const audit = db.getRecentAuditLogs(20, hotel.id).filter(log => log.action === 'DESIGNER_LOGIN');
      assert.equal(audit.length, 1); assert.equal(audit[0].actor, designer.id);
      assert.doesNotMatch(JSON.stringify(audit), /designer-password|designer-login@|PRIVATE-WIFI|PRIVATE-CONTACT/);
      const view = await fetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${data.token}` } });
      assert.equal(view.status, 200); const json = await view.json() as { id: string }; assert.equal(json.id, hotel.id);
      assert.doesNotMatch(JSON.stringify(json), /PRIVATE-WIFI|PRIVATE-CONTACT|Foreign/);
      conn.prepare('UPDATE properties SET archived_at=? WHERE id=?').run('now', hotel.id);
      const archived = await request(base, body(designer.email, 'designer-password-123'));
      assert.equal(archived.status, 401); assert.equal((await fetch(`${base}/api/designer/view`, { headers: { Authorization: `Bearer ${data.token}` } })).status, 401);
      conn.prepare('UPDATE properties SET archived_at=NULL WHERE id=?').run(hotel.id);
      assert.equal(db.getPropertyById(foreign.id)!.name, 'Foreign');
    });
    await serve(createApp().app, async base => {
      assert.equal((await request(base, body(designer.email, 'designer-password-123'))).status, 404, 'test router is not mounted in the application');
      const legacy = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body(designer.email, 'designer-password-123') });
      assert.equal(legacy.status, 401);
    });

    await serve(app(), async base => {
      const membership = conn.prepare('SELECT * FROM property_memberships WHERE user_id=?').get(designer.id) as { id: string; user_id: string; property_id: string; role_id: string; created_at: string };
      const headers = { Authorization: `Bearer ${sessionToken}` };
      conn.prepare('DELETE FROM property_memberships WHERE user_id=?').run(designer.id);
      assert.equal((await request(base, body(designer.email, 'designer-password-123'))).status, 401);
      assert.equal((await fetch(`${base}/api/designer/view`, { headers })).status, 401);
      assert.equal((await fetch(`${base}/api/designer/images/logo`, { headers })).status, 401);
      assert.equal((await fetch(`${base}/api/designer/selection/logo`, { headers })).status, 401);
      assert.throws(() => saveDesignerTextPatch(designer.id, hotel.id, { name: 'Forbidden' }, { name: 'Own' }), DesignerSaveForbidden);
      assert.throws(() => readDesignerImageSelection(designer.id, hotel.id, 'logo'), DesignerImageDenied);
      assert.throws(() => selectDesignerImage(designer.id, hotel.id, 'logo', 'med-abc-abc', { kind: 'none' }), DesignerImageDenied);
      assert.equal(db.getPropertyById(hotel.id)!.name, 'Own');
      conn.prepare('INSERT INTO property_memberships VALUES (?,?,?,?,?)').run(membership.id, membership.user_id, membership.property_id, membership.role_id, membership.created_at);
      assert.equal((await fetch(`${base}/api/designer/view`, { headers })).status, 200);
      conn.prepare('INSERT INTO property_memberships VALUES (?,?,?,?,?)').run('extra-membership', designer.id, foreign.id, 'role-designer', 'now');
      assert.equal((await fetch(`${base}/api/designer/view`, { headers })).status, 401, 'multiple hotel memberships fail closed');
      conn.prepare("DELETE FROM property_memberships WHERE id='extra-membership'").run();
      conn.prepare('UPDATE property_memberships SET property_id=? WHERE user_id=?').run(foreign.id, designer.id);
      assert.equal((await fetch(`${base}/api/designer/view`, { headers })).status, 401, 'membership must match account hotel');
      conn.prepare('UPDATE property_memberships SET property_id=? WHERE user_id=?').run(hotel.id, designer.id);
      const managerRole = (conn.prepare('SELECT role_id FROM users WHERE id=?').get(manager.id) as { role_id: string }).role_id;
      conn.prepare('UPDATE property_memberships SET role_id=? WHERE user_id=?').run(managerRole, designer.id);
      assert.equal((await fetch(`${base}/api/designer/view`, { headers })).status, 401, 'membership must have the designer role');
      conn.prepare("UPDATE property_memberships SET role_id='role-designer' WHERE user_id=?").run(designer.id);
      conn.prepare('UPDATE users SET role_id=? WHERE id=?').run(managerRole, designer.id);
      assert.equal((await fetch(`${base}/api/designer/view`, { headers })).status, 401, 'account role link must match');
      conn.prepare("UPDATE users SET role_id='role-designer' WHERE id=?").run(designer.id);
      conn.prepare('UPDATE users SET is_active=0 WHERE id=?').run(designer.id);
      assert.equal((await request(base, body(designer.email, 'designer-password-123'))).status, 401);
      conn.prepare('UPDATE users SET is_active=1 WHERE id=?').run(designer.id);
      conn.exec("UPDATE roles SET permissions_json='[\"*\"]' WHERE id='role-designer'");
      assert.equal((await request(base, body(designer.email, 'designer-password-123'))).status, 401);
      assert.equal((await fetch(`${base}/api/designer/view`, { headers })).status, 401);
      assert.equal((await fetch(`${base}/api/designer/images/logo`, { headers })).status, 401);
      assert.throws(() => saveDesignerTextPatch(designer.id, hotel.id, { name: 'Forbidden' }, { name: 'Own' }), DesignerSaveForbidden);
      conn.exec("UPDATE roles SET permissions_json='[]' WHERE id='role-designer'");
      conn.exec("CREATE TRIGGER deny_designer_login BEFORE INSERT ON audit_logs WHEN NEW.action='DESIGNER_LOGIN' BEGIN SELECT RAISE(ABORT,'private failure'); END");
      const failure = await request(base, body(designer.email, 'designer-password-123'));
      assert.equal(failure.status, 503); assert.deepEqual(await failure.json(), { error: 'Login unavailable' });
      conn.exec('DROP TRIGGER deny_designer_login');
      assert.equal((await request(base, body(designer.email, 'designer-password-123'))).status, 200);
    });
});

test('login test router enforces input limits, attempt limits and refuses unreviewed proxy configuration', async () => {
  await serve(app(), async base => {
    assert.equal((await request(base, '{}', { 'Content-Type': 'text/plain' })).status, 400);
    assert.equal((await request(base, '{broken')).status, 400);
    assert.equal((await request(base, JSON.stringify({ email: 'a', password: 'b', propertyId: 'other' }))).status, 400);
    assert.equal((await request(base, JSON.stringify({ email: 'a', password: 'x'.repeat(5000) }))).status, 413);
    assert.equal((await request(base, body('none@invalid.test', 'wrong'))).status, 401);
    assert.equal((await request(base, body('none@invalid.test', 'wrong'))).status, 429);
  });
  const proxied = app(); proxied.set('trust proxy', 1);
  await serve(proxied, async base => { assert.equal((await request(base, body('x@invalid.test', 'test'))).status, 503); });
  const unsafeOrder = express(); unsafeOrder.use(express.json()); unsafeOrder.use('/api/designer/auth', createDesignerLoginRouter());
  await serve(unsafeOrder, async base => { assert.equal((await request(base, body('x@invalid.test', 'test'))).status, 400, 'rejects outer parser to preserve the body limit'); });
});
