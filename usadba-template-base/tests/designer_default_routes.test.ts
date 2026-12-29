import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { UserRole } from '../server/types';

test('representative existing admin routes reject a simulated future designer role', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-default-routes-'));
  process.env.DB_PATH = path.join(tmp, 'test.db');
  process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
  process.env.JWT_SECRET = 'designer-route-test-secret-0123456789abcdef';
  process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-designer-test-password';
  const db = await import('../server/db');
  const { createApp } = await import('../server/index');
  const { issueUserToken, setLiveUserResolver } = await import('../server/auth');
  const property = db.addProperty({ name: 'Test', type: 'hotel' });
  const user = db.createUser({ email: 'manager@invalid.test', name: 'Test', password: 'test-password-123', role: 'manager', propertyId: property.id });
  const token = issueUserToken(user);
  const server = createApp().app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    // The optional frontend route is not a backend enablement switch.
    for (const [method, url] of [['POST', '/api/designer/login'], ['GET', '/api/designer/view'], ['POST', '/api/designer/logout'], ['POST', '/api/admin/designer-accounts/nonexistent'], ['GET', '/api/admin/designer-accounts/nonexistent']]) {
      const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: '{}' }) });
      assert.equal(response.status, 404, `${method} ${url} remains unmounted`);
    }
    // Simulate a future live role without creating one in the schema or enabling it in the app.
    setLiveUserResolver(() => ({ role: 'designer' as UserRole, propertyId: property.id, isActive: true }));
    for (const [method, url] of [
      ['GET', '/api/state'],
      ['GET', '/api/admin/guests'], ['POST', '/api/admin/guests'],
      ['GET', '/api/admin/reservations'], ['POST', '/api/admin/reservations'],
      ['GET', '/api/admin/requests'], ['GET', '/api/admin/devices'],
      ['GET', '/api/admin/users'], ['GET', '/api/admin/audit'],
      ['POST', '/api/admin/stream-ticket'],
      ['POST', '/api/admin/rooms/nonexistent/preview-token'],
      ['PUT', `/api/admin/properties/${property.id}`],
      ['GET', `/api/admin/properties/${property.id}/fonts`],
      ['GET', '/api/admin/media/nonexistent/signed-url'],
    ]) {
      const response = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: '{}' }) });
      assert.equal(response.status, 403, `${method} ${url}`);
    }
  } finally {
    setLiveUserResolver(null);
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
