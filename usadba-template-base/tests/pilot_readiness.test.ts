import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const script = path.resolve('scripts/pilot-readiness.sh');

test('pilot inventory selects safe Docker fields and does not issue changing commands', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pilot-inventory-'));
  const calls = path.join(tmp, 'calls');
  try {
    fs.writeFileSync(path.join(tmp, 'docker'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$CALLS"\ncase "$*" in *'--format'*) echo 'selected field';; esac\n` , { mode: 0o755 });
    fs.writeFileSync(path.join(tmp, 'curl'), '#!/bin/sh\nprintf 200\n', { mode: 0o755 });
    const result = execFileSync('bash', [script, 'hotel-test'], { cwd: tmp, env: { ...process.env, PATH: `${tmp}:/usr/bin:/bin`, CALLS: calls }, encoding: 'utf8' });
    const commands = fs.readFileSync(calls, 'utf8').trim().split('\n');
    assert.equal(commands.length, 3);
    assert.equal(commands[0], 'inspect hotel-test');
    assert.ok(commands.slice(1).every(line => line.startsWith('inspect --format ')));
    assert.ok(commands.every(line => !/\.Config|\.Env|exec|restart|stop|start/.test(line)));
    assert.match(result, /Local HTTP health status: 200/);
    assert.match(result, /Inventory only/);
    assert.throws(() => execFileSync('bash', [script, '--help'], { cwd: tmp, stdio: 'pipe' }));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
