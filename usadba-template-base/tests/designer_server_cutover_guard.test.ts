import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

const script = path.resolve('scripts/designer-server-cutover.sh');
const base = { PATH: process.env.PATH, PILOT_IMAGE: 'synthetic', PILOT_OLD_IMAGE: 'synthetic', PILOT_STAGE: '/opt/smart-hotel-tv/data/designer-deploy-synthetic', PILOT_BACKUP: 'backup-20261229T124116Z' };
function run(env: Record<string, string | undefined>) {
  return spawnSync('bash', [script], { env, encoding: 'utf8', timeout: 5000 });
}
test('server cutover script has valid bash syntax and requires explicit opt-in before running commands', () => {
  assert.equal(spawnSync('bash', ['-n', script]).status, 0);
  const denied = run(base);
  assert.equal(denied.status, 2);
  assert.match(denied.stderr, /PILOT_APPLY/);
  const invalid = run({ ...base, PILOT_APPLY: 'replace-main-database', PILOT_STAGE: '/tmp/wrong' });
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Invalid stage path/);
  const invalidBackup = run({ ...base, PILOT_APPLY: 'replace-main-database', PILOT_BACKUP: '../../bad' });
  assert.equal(invalidBackup.status, 2);
  assert.match(invalidBackup.stderr, /Invalid backup name/);
});
