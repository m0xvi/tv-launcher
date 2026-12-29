import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const script = path.resolve('scripts/designer-staff-ui-deploy.sh');
test('staff UI deployment requires opt-in and builds its runtime from the existing image', () => {
  assert.equal(spawnSync('bash', ['-n', script]).status, 0);
  const denied = spawnSync('bash', [script], { encoding: 'utf8', env: { PATH: process.env.PATH, STAFF_UI_BASE: 'synthetic', STAFF_UI_COMMIT: 'synthetic' } });
  assert.equal(denied.status, 2);
  assert.match(denied.stderr, /STAFF_UI_APPLY/);
  const source = fs.readFileSync(script, 'utf8');
  assert.match(source, /FROM \$\{BASE_IMAGE\}/);
  assert.match(source, /COPY --from=frontend \/app\/dist \/app\/dist/);
  assert.doesNotMatch(source, /designer-pilot-copy-check|restore\.ts|hotel-tv\.db/);
});
