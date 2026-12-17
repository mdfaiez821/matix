import test from 'node:test';
import assert from 'node:assert/strict';
import { planSync, runSync } from '../app/js/sync.js';

test('sync plan: push new, adopt remote, remove admin-reset, first commit wins', () => {
  const local = { a: { attemptId: '1', synced: false }, b: { attemptId: '2', synced: true }, c: { attemptId: '3', synced: true }, d: { attemptId: 'mine', synced: false } };
  const server = { c: { attemptId: '3' }, d: { attemptId: 'other-device' }, e: { attemptId: '9' } };
  const p = planSync(local, server);
  assert.deepEqual(p.push, ['a']);
  assert.deepEqual(p.remove, ['b']);           // synced before, now gone on server -> admin reset
  assert.deepEqual(p.adopt.sort(), ['d', 'e']); // other device first / checked elsewhere
});

test('runSync: offline attempt loses to a device that synced first', async () => {
  const mem = { x: { attemptId: 'L', synced: false, values: { v: 1 }, results: {} } };
  const store = {
    allAttempts: async () => ({ ...mem }),
    putAttempt: async (p, pid, a) => { mem[pid] = a; },
    deleteAttempt: async (p, pid) => { delete mem[pid]; },
  };
  let serverState = {};
  const cloud = {
    pullAttempts: async () => serverState,
    pushAttempt: async () => ({ status: 'conflict', server: { attemptId: 'R', values: { v: 2 }, results: {}, at: 5 } }),
  };
  const r = await runSync({ profile: 'p', matric: 'm', classId: 'c', modules: ['C1'], store, cloud, moduleOf: () => 'C1' });
  assert.equal(r.conflicts, 1);
  assert.equal(mem.x.attemptId, 'R');
  assert.equal(mem.x.synced, true);
});
