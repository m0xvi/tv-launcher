/** Disposable container integration test; invoked only by font-stack-smoke.sh. */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const base = 'http://127.0.0.1:3001';
const phase = process.env.PHASE;
const stateFile = '/tmp/font-stack-smoke-state.json';
const source = fs.readFileSync('/tmp/font-stack-smoke.woff2');
const adminEmail = 'font-ci@example.test';
const adminPassword = 'Temporary-Font-CI-Password-12345';
async function api(method, url, { token, json, bytes, device } = {}) {
  return fetch(`${base}${url}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(device ? { 'X-Device-Token': device } : {}),
      ...(json ? { 'Content-Type': 'application/json' } : {}), ...(bytes ? { 'Content-Type': 'application/octet-stream' } : {}) },
    body: json ? JSON.stringify(json) : bytes,
  });
}
async function expect(response, status) {
  if (response.status !== status) throw new Error(`Unexpected status ${response.status}, expected ${status}: ${(await response.text()).slice(0, 150)}`);
  return response;
}
async function login() {
  return (await (await expect(await api('POST', '/api/auth/login', { json: { email: adminEmail, password: adminPassword } }), 200)).json()).token;
}
async function pair(token, roomId) {
  const { code } = await (await expect(await api('POST', '/api/pairing/init'), 200)).json();
  const result = await (await expect(await api('POST', '/api/admin/pairing/claim', { token, json: { code, roomId } }), 200)).json();
  assert.ok(result.session?.deviceToken);
  return result.session.deviceToken;
}

if (phase === 'setup') {
  const token = await login();
  const a = await (await expect(await api('POST', '/api/admin/properties', { token, json: { name: 'Font CI A', type: 'hotel' } }), 201)).json();
  const b = await (await expect(await api('POST', '/api/admin/properties', { token, json: { name: 'Font CI B', type: 'hotel' } }), 201)).json();
  const roomA = await (await expect(await api('POST', '/api/admin/rooms', { token, json: { propertyId: a.id, name: 'Room A', roomNumber: '1' } }), 201)).json();
  const roomB = await (await expect(await api('POST', '/api/admin/rooms', { token, json: { propertyId: b.id, name: 'Room B', roomNumber: '2' } }), 201)).json();
  const deviceA = await pair(token, roomA.id); const deviceB = await pair(token, roomB.id);
  const basePath = `/api/admin/properties/${a.id}/fonts`;
  const listing = await (await expect(await api('GET', basePath, { token }), 200)).json();
  assert.equal(listing.uploadConfigured, true); assert.deepEqual(listing.fonts, []);
  const upload = await (await expect(await api('POST', basePath, { token, bytes: source }), 201)).json();
  assert.match(upload.font.id, /^font-[0-9a-f]{32}$/);
  const fontId = upload.font.id;
  const admin = await expect(await api('GET', `${basePath}/${fontId}`, { token }), 200);
  const bytes = Buffer.from(await admin.arrayBuffer());
  assert.equal(admin.headers.get('content-type'), 'font/ttf'); assert.equal(bytes.subarray(0, 4).toString('hex'), '00010000');
  assert.notDeepEqual(bytes, source);
  const tvPath = `/api/tv/${roomA.id}/fonts/${fontId}`;
  await expect(await api('GET', tvPath, { device: deviceA }), 404); // not saved
  await expect(await api('PUT', `/api/admin/properties/${a.id}`, { token, json: { tvAppearance: { version: 1, elements: {}, customFonts: { body: fontId } } } }), 200);
  const selected = await expect(await api('GET', tvPath, { device: deviceA }), 200);
  assert.equal(selected.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await selected.arrayBuffer()), bytes);
  await expect(await api('GET', tvPath), 401);
  await expect(await api('GET', `/api/tv/${roomB.id}/fonts/${fontId}`, { device: deviceB }), 404);
  await expect(await api('DELETE', `${basePath}/${fontId}`, { token }), 409);
  fs.writeFileSync(stateFile, JSON.stringify({ propertyId: a.id, roomId: roomA.id, device: deviceA, fontId, size: bytes.length }), { mode: 0o600 });
  console.log('Stack: isolated worker, upload, saved selection and room-scoped delivery passed.');
} else if (phase === 'worker-down') {
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); const token = await login();
  const path = `/api/admin/properties/${state.propertyId}/fonts`;
  const before = await (await expect(await api('GET', path, { token }), 200)).json();
  await expect(await api('POST', path, { token, bytes: source }), 503);
  const after = await (await expect(await api('GET', path, { token }), 200)).json();
  assert.equal(after.fonts.length, before.fonts.length);
  await expect(await api('GET', `/api/tv/${state.roomId}/fonts/${state.fontId}`, { device: state.device }), 200);
  console.log('Worker offline: new upload fails closed, previously saved font still available.');
} else if (phase === 'verify') {
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); const token = await login();
  const path = `/api/admin/properties/${state.propertyId}/fonts`;
  const selected = await expect(await api('GET', `/api/tv/${state.roomId}/fonts/${state.fontId}`, { device: state.device }), 200);
  assert.equal((await selected.arrayBuffer()).byteLength, state.size);
  const next = await (await expect(await api('POST', path, { token, bytes: source }), 201)).json();
  assert.notEqual(next.font.id, state.fontId);
  await expect(await api('DELETE', `${path}/${next.font.id}`, { token }), 200);
  await expect(await api('PUT', `/api/admin/properties/${state.propertyId}`, { token, json: { tvAppearance: null } }), 200);
  await expect(await api('DELETE', `${path}/${state.fontId}`, { token }), 200);
  await expect(await api('GET', `/api/tv/${state.roomId}/fonts/${state.fontId}`, { device: state.device }), 404);
  console.log('Restart: saved file and pairing persist; worker recovery, reset and deletion passed.');
} else throw new Error('Unknown smoke phase');
