import assert from 'node:assert/strict';
import { test } from 'node:test';

// Deliberately idealized state machine, not an implementation or restore tool.
// The atomic fence below is an ASSUMPTION about the write resource, not SQLite
// behavior established by this test. No actual processes, storage or network.
type State = {
  authority: number | null;
  resourceFence: number;
  open: boolean;
  checked: boolean;
  restored: boolean;
  staleCommit: boolean;
};
type Event = 'check' | 'block' | 'restore' | 'write';
const initial = (): State => ({ authority: 1, resourceFence: 1, open: true, checked: false, restored: false, staleCommit: false });

function step(s: State, event: Event, atomicFence: boolean): void {
  if (event === 'check') s.checked = s.open && s.authority === 1;
  if (event === 'block') {
    // Idealized atomic operation across the gate AND the write resource.
    s.open = false; s.authority = 2;
    if (atomicFence) s.resourceFence = 2;
  }
  if (event === 'restore') s.restored = true;
  if (event === 'write' && s.checked && (!atomicFence || s.resourceFence === 1)) {
    // The write represents a request authorized before the block.
    if (s.restored) s.staleCommit = true;
  }
}

function permutations<T>(values: T[]): T[][] {
  return values.length === 0 ? [[]] : values.flatMap((value, i) => permutations(values.filter((_, j) => i !== j)).map(rest => [value, ...rest]));
}

test('synthetic interleavings: read-then-commit permits stale write after recovery', () => {
  const orders = permutations<Event>(['check', 'block', 'restore', 'write'])
    .filter(order => order.indexOf('block') < order.indexOf('restore'));
  const vulnerable = orders.filter(order => {
    const state = initial(); for (const event of order) step(state, event, false);
    return state.staleCommit;
  });
  assert.ok(vulnerable.some(order => order.join(',') === 'check,block,restore,write'));
  for (const order of orders) {
    const state = initial(); for (const event of order) step(state, event, true);
    assert.equal(state.staleCommit, false, order.join(','));
  }
});

test('synthetic authority: unavailable or blocked is fail-closed; rollback revives old authorization', () => {
  const state = initial(); state.authority = null;
  step(state, 'check', false); assert.equal(state.checked, false);
  state.authority = 1; state.open = false;
  step(state, 'check', false); assert.equal(state.checked, false);
  // Simulates rollback of BOTH the gate and generation, not just a failed read.
  state.open = true; state.authority = 1;
  step(state, 'check', false); assert.equal(state.checked, true);
});

test('synthetic backup also restores identity: rotating sessions is not an account review', () => {
  const backup = { password: 'old', role: 'designer', sessionGeneration: 1 };
  const current = { password: 'new', role: 'disabled', sessionGeneration: 1 };
  const restored = { ...backup, sessionGeneration: 2 };
  assert.notEqual(restored.sessionGeneration, current.sessionGeneration);
  assert.notEqual(restored.password, current.password);
  assert.notEqual(restored.role, current.role);
});
