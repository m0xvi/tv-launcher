import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import type { User, UserRole } from '../server/types';
import { hasOnlyDesignerEditableFields } from '../server/designerAccessPolicy';

process.env.JWT_SECRET = 'designer-foundation-test-secret-0123456789abcdef';
const { issueUserToken, requireAuth, setLiveUserResolver } = await import('../server/auth');

const account = (role: string): User => ({ id: 'user-test', email: 'test@invalid.test', name: 'Test', role: role as UserRole, propertyId: 'property-a', createdAt: '2026-01-01T00:00:00Z' });

test('default authenticated routes fail closed for future roles and preserve current roles', async () => {
  const app = express();
  app.get('/default', requireAuth(), (_req, res) => res.sendStatus(204));
  app.get('/empty-roles', requireAuth([]), (_req, res) => res.sendStatus(204));
  app.get('/manager', requireAuth(['manager']), (_req, res) => res.sendStatus(204));
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string, token?: string) => fetch(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  try {
    setLiveUserResolver(null);
    assert.equal((await get('/default')).status, 401);
    for (const role of ['super_admin', 'manager', 'receptionist']) {
      const token = issueUserToken(account(role));
      assert.equal((await get('/default', token)).status, 204, role);
      assert.equal((await get('/empty-roles', token)).status, 204, role);
      assert.equal((await get('/manager', token)).status, role === 'manager' ? 204 : 403, role);
    }
    for (const future of ['designer', 'unknown']) {
      const token = issueUserToken(account(future));
      assert.equal((await get('/default', token)).status, 403, future);
      assert.equal((await get('/empty-roles', token)).status, 403, future);
      assert.equal((await get('/manager', token)).status, 403, future);
    }
    const previousManager = issueUserToken(account('manager'));
    setLiveUserResolver(() => ({ role: 'designer' as UserRole, propertyId: 'property-a', isActive: true }));
    assert.equal((await get('/default', previousManager)).status, 403, 'a changed live role is checked on the next request');
    setLiveUserResolver(() => ({ role: 'manager', propertyId: 'property-a', isActive: false }));
    assert.equal((await get('/default', previousManager)).status, 401, 'deactivation takes effect on the next request');
  } finally {
    setLiveUserResolver(null);
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('future designer field gate rejects unknown, sensitive and mixed patches', () => {
  for (const patch of [
    { name: 'Hotel', defaultWelcomeNote: 'Welcome', logoUrl: '/api/media/med-1', customGuide: [] },
    { tvAppearance: null, fontTheme: 'heritage', accentColor: '#ffffff' },
    { guestGuide: [], amenities: [], houseRules: [], checkoutChecklist: [] },
  ]) assert.equal(hasOnlyDesignerEditableFields(patch), true);
  for (const key of ['wifiPassword', 'wifiSsid', 'wifiSecurity', 'showWifi', 'whatsappContact', 'defaultCheckoutTime', 'latitude', 'longitude', 'timezone', 'guestAppPackages', 'archivedAt', 'propertyId', 'role', 'password']) {
    assert.equal(hasOnlyDesignerEditableFields({ defaultWelcomeNote: 'Welcome', [key]: 'x' }), false, key);
  }
  for (const value of [null, [], 'text', 1, {}, Object.create({ wifiPassword: 'hidden' }), JSON.parse('{"__proto__":{"admin":true},"name":"x"}')]) {
    assert.equal(hasOnlyDesignerEditableFields(value), false);
  }
  assert.equal(hasOnlyDesignerEditableFields({ name: 'x', [Symbol('hidden')]: 'x' }), false);
  // This gate does not validate values or media access: the eventual endpoint must do so separately.
  assert.equal(hasOnlyDesignerEditableFields({ tvAppearance: 'not-valid' }), true);
});
