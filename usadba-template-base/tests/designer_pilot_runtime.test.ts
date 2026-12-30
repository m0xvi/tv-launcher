import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-pilot-runtime-'));
const file = path.join(tmp, 'pilot.db'); const migrations = path.resolve('db/migrations');
process.env.DB_PATH = file; process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'synthetic-pilot-runtime-secret-0123456789'; process.env.DEFAULT_ADMIN_PASSWORD = 'synthetic-bootstrap-password';
const db = await import('../server/db');
const { createDesignerAccount } = await import('../server/designerAccounts');
const { applyDesignerRolePilot, migrateDesignerDraftSchema, migrateDesignerPublishedScenesSchema, migrateDesignerReviewScenesSchema, matchesDesignerPilotSchema } = await import('../server/designerRoleMigrationPilot');
const { prepareDesignerPilotRuntime } = await import('../server/designerPilotRuntime');
const { issueGenerationLabSession, verifyGenerationLabSession } = await import('../experiments/designer-session-generation');
const oldSource = { readCurrent: () => 'gen_11111111111111111111111111111111' };
function tx<T>(conn: DatabaseSync, callback: () => T): T { conn.exec('BEGIN IMMEDIATE'); try { const value = callback(); conn.exec('COMMIT'); return value; } catch (error) { if (conn.isTransaction) conn.exec('ROLLBACK'); throw error; } }

test('startup validates schema, rolls back failed cleanup, locks one instance and rejects old sessions', () => {
  let first: ReturnType<typeof prepareDesignerPilotRuntime> | undefined; let second: ReturnType<typeof prepareDesignerPilotRuntime> | undefined;
  try {
    const hotel = db.addProperty({ name: 'Synthetic', type: 'hotel' });
    const manager = db.createUser({ email: 'manager@invalid.test', name: 'Manager', password: 'synthetic-manager-password', role: 'manager', propertyId: hotel.id });
    const conn = db.getDb();
    assert.deepEqual(applyDesignerRolePilot(conn, migrations, { enabled: true, isolatedCopyConfirmed: true, includeSessionSchema: true }), { ok: true, committed: true });
    const designer = createDesignerAccount(manager.id, hotel.id, { email: 'designer@invalid.test', name: 'Designer', password: 'synthetic-designer-password' });
    const stale = tx(conn, () => issueGenerationLabSession(conn, oldSource, designer.id));
    conn.exec('CREATE TABLE unexpected_pilot_object(id INTEGER)');
    assert.throws(() => prepareDesignerPilotRuntime(file, migrations, db.getDb), /startup unavailable/);
    assert.equal(fs.existsSync(`${file}.designer-pilot.lock`), false);
    conn.exec('DROP TABLE unexpected_pilot_object');
    const originalPrepare = conn.prepare.bind(conn);
    conn.prepare = ((sql: string) => {
      if (sql.startsWith('INSERT INTO audit_logs')) throw new Error('synthetic audit failure');
      return originalPrepare(sql);
    }) as typeof conn.prepare;
    try { assert.throws(() => prepareDesignerPilotRuntime(file, migrations, db.getDb), /startup unavailable/); }
    finally { conn.prepare = originalPrepare; }
    assert.equal(fs.existsSync(`${file}.designer-pilot.lock`), false);
    assert.ok(tx(conn, () => verifyGenerationLabSession(conn, oldSource, stale)), 'cleanup rolled back on failed audit');
    assert.equal(conn.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_font_names'").get(), undefined, 'schema change rolls back on startup failure');
    first = prepareDesignerPilotRuntime(file, migrations, db.getDb);
    const font = 'font-0123456789abcdef0123456789abcdef';
    conn.prepare('INSERT INTO tv_fonts VALUES (?, ?, ?, ?, ?)').run(font, hotel.id, 'font/ttf', Buffer.from('000100000000000000000000', 'hex'), 'now');
    conn.prepare('INSERT INTO designer_font_names VALUES (?, ?)').run(font, 'Тестовый шрифт');
    assert.equal(tx(conn, () => verifyGenerationLabSession(conn, first!.source, stale)), null);
    assert.throws(() => prepareDesignerPilotRuntime(file, migrations, db.getDb), /startup unavailable/);
    const fresh = tx(conn, () => issueGenerationLabSession(conn, first!.source, designer.id));
    assert.ok(tx(conn, () => verifyGenerationLabSession(conn, first!.source, fresh)));
    first.release(); first = undefined;
    // A combined upgrade must roll back BOTH tables if the second DDL fails.
    const execute = conn.exec.bind(conn);
    conn.exec = ((sql: string) => { execute(sql); if (sql.startsWith('CREATE TABLE designer_published_scenes')) throw new Error('injected combined failure'); }) as typeof conn.exec;
    try { assert.throws(() => migrateDesignerReviewScenesSchema(conn, migrations), /injected combined failure/); }
    finally { conn.exec = execute; }
    assert.equal(conn.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_draft_templates'").get(), undefined);
    assert.equal(conn.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_published_scenes'").get(), undefined);
    assert.equal(matchesDesignerPilotSchema(conn, migrations), true);
    // The individual migration remains explicit and transactional.
    conn.exec = ((sql: string) => { execute(sql); if (sql.startsWith('CREATE TABLE designer_draft_templates')) throw new Error('injected migration failure'); }) as typeof conn.exec;
    try { assert.throws(() => migrateDesignerDraftSchema(conn, migrations), /injected/); }
    finally { conn.exec = execute; }
    assert.equal(conn.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_draft_templates'").get(), undefined);
    assert.equal(matchesDesignerPilotSchema(conn, migrations), true);
    conn.exec('CREATE TABLE unexpected_draft_migration_test(id INTEGER)');
    assert.throws(() => migrateDesignerDraftSchema(conn, migrations), /Unexpected pilot schema/);
    assert.equal(conn.isTransaction, false);
    assert.equal(conn.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_draft_templates'").get(), undefined);
    conn.exec('DROP TABLE unexpected_draft_migration_test');
    conn.exec('PRAGMA foreign_keys=OFF');
    assert.throws(() => migrateDesignerDraftSchema(conn, migrations), /Foreign keys required/);
    conn.exec('PRAGMA foreign_keys=ON');
    assert.equal(migrateDesignerDraftSchema(conn, migrations), 'created');
    assert.equal(migrateDesignerDraftSchema(conn, migrations), 'already-present');
    assert.equal(matchesDesignerPilotSchema(conn, migrations), true);
    conn.prepare("INSERT INTO designer_draft_templates(id,property_id,name,status,revision,content_json,baseline_json,updated_at) VALUES (?,?,?,'draft',1,'{}','{}','now')").run('draft-test', hotel.id, 'Черновик');
    conn.exec = ((sql: string) => { execute(sql); if (sql.startsWith('CREATE TABLE designer_published_scenes')) throw new Error('injected scene migration failure'); }) as typeof conn.exec;
    try { assert.throws(() => migrateDesignerPublishedScenesSchema(conn, migrations), /injected/); }
    finally { conn.exec = execute; }
    assert.equal(conn.prepare("SELECT 1 FROM sqlite_schema WHERE name='designer_published_scenes'").get(), undefined);
    conn.exec('CREATE TABLE unexpected_scene_migration_test(id INTEGER)');
    assert.throws(() => migrateDesignerPublishedScenesSchema(conn, migrations), /Unexpected pilot schema/);
    conn.exec('DROP TABLE unexpected_scene_migration_test');
    conn.exec('PRAGMA foreign_keys=OFF');
    assert.throws(() => migrateDesignerPublishedScenesSchema(conn, migrations), /Foreign keys required/);
    conn.exec('PRAGMA foreign_keys=ON');
    assert.equal(migrateDesignerPublishedScenesSchema(conn, migrations), 'created');
    assert.equal(migrateDesignerPublishedScenesSchema(conn, migrations), 'already-present');
    assert.equal(migrateDesignerReviewScenesSchema(conn, migrations), 'already-present');
    assert.equal(migrateDesignerDraftSchema(conn, migrations), 'already-present');
    assert.equal(matchesDesignerPilotSchema(conn, migrations), true);
    conn.prepare('INSERT INTO designer_published_scenes(property_id,scenes_json) VALUES (?,?)').run(hotel.id, '{}');
    second = prepareDesignerPilotRuntime(file, migrations, db.getDb);
    assert.equal((conn.prepare('SELECT scenes_json FROM designer_published_scenes WHERE property_id=?').get(hotel.id) as {scenes_json: string}).scenes_json, '{}');
    assert.equal((conn.prepare('SELECT name FROM designer_draft_templates WHERE id=?').get('draft-test') as {name: string}).name, 'Черновик');
    assert.equal((conn.prepare('SELECT display_name FROM designer_font_names WHERE font_id=?').get(font) as {display_name: string}).display_name, 'Тестовый шрифт');
    assert.equal(tx(conn, () => verifyGenerationLabSession(conn, second!.source, fresh)), null);
    assert.equal((conn.prepare("SELECT count(*) AS n FROM audit_logs WHERE action='DESIGNER_PILOT_START'").get() as {n: number}).n, 2);
  } finally { second?.release(); first?.release(); db.resetDbConnection(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('startup refuses an unprepared database before opening the application connection', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-pilot-invalid-')); const invalid = path.join(dir, 'invalid.db');
  const setup = new DatabaseSync(invalid); setup.exec('CREATE TABLE placeholder(id INTEGER)'); setup.close();
  try {
    let opened = false;
    assert.throws(() => prepareDesignerPilotRuntime(invalid, migrations, () => { opened = true; return new DatabaseSync(invalid); }), /startup unavailable/);
    assert.equal(opened, false); assert.equal(fs.existsSync(`${invalid}.designer-pilot.lock`), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
