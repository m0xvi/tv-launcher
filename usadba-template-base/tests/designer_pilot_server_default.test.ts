import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';

test('ordinary server startup leaves designer API off and creates no pilot lock', { timeout: 25_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-default-process-')); const file = path.join(tmp, 'app.db');
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = (socket.address() as net.AddressInfo).port; await new Promise<void>(resolve => socket.close(() => resolve()));
  const env = { ...process.env, NODE_ENV: 'test', PORT: String(port), DB_PATH: file, UPLOADS_DIR: path.join(tmp, 'uploads'), JWT_SECRET: 'synthetic-default-process-secret-0123456789', DEFAULT_ADMIN_PASSWORD: 'synthetic-admin-password', DESIGNER_PILOT_ENABLED: '0', TRUST_PROXY: '' };
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise<void>((resolve, reject) => {
      let output = ''; const timer = setTimeout(() => reject(new Error('startup timeout')), 12_000);
      child.stdout!.on('data', chunk => { output += chunk.toString(); if (output.includes('API listening')) { clearTimeout(timer); resolve(); } });
      child.stderr!.resume(); child.once('exit', () => { clearTimeout(timer); reject(new Error('startup failed')); });
    });
    const response = await fetch(`http://127.0.0.1:${port}/api/designer/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 404); assert.equal(fs.existsSync(`${file}.designer-pilot.lock`), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
