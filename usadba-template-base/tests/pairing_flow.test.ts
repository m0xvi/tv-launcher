import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPairingFlow } from '../src/lib/pairingFlow';

test('pairing retries an initial network failure and completes after service recovers', async () => {
  let pending: (() => void) | undefined;
  let attempts = 0;
  let retries = 0;
  let code = '';
  let result: string | undefined;
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  const stop = startPairingFlow({
    findRoom: async () => null,
    init: async () => { if (++attempts === 1) throw new Error('offline'); return { code: '123-456' }; },
    poll: async () => ({ code: '123-456', roomId: 'room-1', deviceToken: 'token' }),
    onCode: value => { code = value; },
    onRoom: (room, token) => { result = `${room}:${token}`; },
    onRetry: () => { retries++; },
    onWaiting: () => {},
    isExpired: () => false,
    schedule: fn => { pending = fn; return 1 as unknown as ReturnType<typeof setTimeout>; },
    cancel: () => { pending = undefined; },
  });
  await flush();
  assert.equal(retries, 1);
  assert.ok(pending, 'network error schedules another request');
  pending!();
  await flush();
  assert.equal(attempts, 2);
  assert.equal(code, '123-456');
  pending!();
  await flush();
  assert.equal(result, 'room-1:token');
  stop();
});

test('a stopped pairing flow does not schedule work after an in-flight request completes', async () => {
  let finish!: (room: string | null) => void;
  let scheduled = 0;
  const stop = startPairingFlow({
    findRoom: () => new Promise<string | null>(resolve => { finish = resolve; }),
    init: async () => ({ code: 'x' }), poll: async () => ({ code: 'x' }),
    onCode: () => {}, onRoom: () => {}, onRetry: () => {}, onWaiting: () => {}, isExpired: () => false,
    schedule: () => { scheduled++; return 1 as unknown as ReturnType<typeof setTimeout>; }, cancel: () => {},
  });
  stop();
  finish(null);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(scheduled, 0);
});

test('expired pairing code is replaced, while transient poll errors retain it', async () => {
  let pending: (() => void) | undefined;
  let pollCount = 0;
  let initCount = 0;
  const codes: string[] = [];
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  const stop = startPairingFlow({
    findRoom: async () => null,
    init: async () => ({ code: `code-${++initCount}` }),
    poll: async () => { if (++pollCount === 1) throw new Error('offline'); throw new Error('expired'); },
    onCode: c => { codes.push(c); }, onRoom: () => {}, onRetry: () => {}, onWaiting: () => {},
    isExpired: e => e instanceof Error && e.message === 'expired',
    schedule: fn => { pending = fn; return 1 as unknown as ReturnType<typeof setTimeout>; },
    cancel: () => { pending = undefined; },
  });
  await flush();
  pending!(); await flush();
  assert.deepEqual(codes, ['code-1'], 'temporary disconnection does not replace code');
  pending!(); await flush();
  assert.deepEqual(codes, ['code-1', ''], 'server confirmed code expiration');
  pending!(); await flush();
  assert.deepEqual(codes, ['code-1', '', 'code-2']);
  stop();
});
