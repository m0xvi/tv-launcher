import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-copy-test-'));
process.env.DB_PATH = path.join(tmp, 'fixture.db'); process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'designer-copy-test-secret-0123456789abcdef'; process.env.DEFAULT_ADMIN_PASSWORD = 'temporary-diagnostic-password';
const appDb = await import('../server/db');
const { diagnoseDesignerCopy, inspectDesignerCopy } = await import('../experiments/designer-copy-diagnostic');
const migrations = path.resolve('db/migrations'); const script = path.resolve('experiments/designer-copy-diagnostic.ts');
const tsx = path.resolve('node_modules/tsx/dist/cli.mjs');
const hash = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const backup = (filename: string) => appDb.getDb().prepare('VACUUM INTO ?').run(filename);

test('diagnostic reads detached synthetic snapshots without changes or private output and fails closed', () => {
  try {
    const hotel = appDb.addProperty({ name: 'PRIVATE-HOTEL-NAME', type: 'hotel' });
    appDb.updateProperty(hotel.id, { wifiSsid: 'PRIVATE-NETWORK', wifiPassword: 'PRIVATE-PASSWORD', customGuide: [{ id: 'history', title: 'PRIVATE-TEXT', description: '', children: [] }] });
    const conn = appDb.getDb();
    conn.exec('BEGIN');
    try { assert.deepEqual(inspectDesignerCopy(conn, migrations), { ok: false, reason: 'read_only_required' }); }
    finally { conn.exec('ROLLBACK'); }
    const clean = path.join(tmp, 'clean.db'); backup(clean); const before = hash(clean);
    const ok = diagnoseDesignerCopy(clean, migrations);
    assert.deepEqual(ok, { ok: true, properties: 1, incompatible: { guestGuide: 0, customGuide: 0, amenities: 0, houseRules: 0, checkoutChecklist: 0 } });
    assert.equal(hash(clean), before);
    const subprocessEnv = { ...process.env }; delete subprocessEnv.JWT_SECRET; delete subprocessEnv.DEFAULT_ADMIN_PASSWORD;
    const command = (args: string[]) => spawnSync(process.execPath, [tsx, script, ...args], { cwd: tmp, env: { ...subprocessEnv, NODE_NO_WARNINGS: '1' }, encoding: 'utf8', timeout: 30000 });
    const run = command(['--isolated-copy', clean]); assert.equal(run.status, 0); assert.deepEqual(JSON.parse(run.stdout), ok);
    assert.equal(run.stderr, ''); assert.doesNotMatch(run.stdout, /PRIVATE|hotel-|test\.db|clean\.db/);
    assert.equal(fs.existsSync(path.join(tmp, 'data')), false, 'diagnostic must not initialize auth or create secrets');
    assert.equal(hash(clean), before);
    assert.equal(command([]).status, 2);
    const sidecar = `${clean}-wal`; fs.writeFileSync(sidecar, '');
    assert.deepEqual(diagnoseDesignerCopy(clean, migrations), { ok: false, reason: 'unsafe_file' }); fs.unlinkSync(sidecar);
    const link = path.join(tmp, 'link.db'); fs.symlinkSync(clean, link);
    assert.deepEqual(diagnoseDesignerCopy(link, migrations), { ok: false, reason: 'unsafe_file' });
    const missing = command(['--isolated-copy', path.join(tmp, 'PRIVATE-MISSING')]); assert.equal(missing.status, 2); assert.doesNotMatch(missing.stdout + missing.stderr, /PRIVATE-MISSING|PRIVATE-/);

    conn.prepare('UPDATE amenities SET id = ? WHERE property_id = ? AND sort_order = 0').run('PRIVATE-OLD-ID', hotel.id);
    conn.prepare('UPDATE properties SET custom_guide_json = ? WHERE id = ?').run('{PRIVATE-INVALID', hotel.id);
    const legacy = path.join(tmp, 'legacy.db'); backup(legacy); const legacyHash = hash(legacy);
    const result = diagnoseDesignerCopy(legacy, migrations);
    assert.deepEqual(result, { ok: false, properties: 1, incompatible: { guestGuide: 0, customGuide: 1, amenities: 1, houseRules: 0, checkoutChecklist: 0 } });
    const legacyRun = command(['--isolated-copy', legacy]); assert.equal(legacyRun.status, 2); assert.deepEqual(JSON.parse(legacyRun.stdout), result);
    assert.doesNotMatch(legacyRun.stdout + legacyRun.stderr, /PRIVATE|legacy\.db/); assert.equal(hash(legacy), legacyHash);
    conn.exec('CREATE TABLE unexpected_schema (id TEXT)');
    const altered = path.join(tmp, 'schema.db'); backup(altered);
    assert.deepEqual(diagnoseDesignerCopy(altered, migrations), { ok: false, reason: 'schema', schemaReason: 'schema_mismatch' });
  } finally { appDb.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
