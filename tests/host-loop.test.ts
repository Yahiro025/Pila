import assert from 'node:assert/strict';
import test from 'node:test';
import type { Backend, Clock, Engine } from '../lib/contracts';
import { startHostLoops } from '../lib/host-loop';
import { FakeClock } from './fakes/fake-clock';

type LoopEngine = Pick<Engine, 'pullAfter' | 'onActions' | 'tick'>;

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test('host loops poll on 700 ms cadence, retry failed pulls without advancing cursor, and tick on 250 ms cadence', async () => {
  const clock = new FakeClock();
  const pulls: number[] = [];
  const batches: number[][] = [];
  let fail = true;
  let cursor = 4;
  let ticks = 0;
  const backend = {
    hostPull: async (_code: string, _key: string, after: number) => {
      pulls.push(after);
      if (fail) {
        fail = false;
        throw new Error('temporary pull failure');
      }
      return { now: clock.now(), players: [], actions: [{
        id: 5, pid: 'p1', kind: 'hello', payload: { kind: 'hello' }, created_at: clock.now(),
      }] };
    },
  } as unknown as Backend;
  const engine: LoopEngine = {
    pullAfter: () => cursor,
    onActions: (rows) => { batches.push(rows.map((row) => row.id)); cursor = rows.reduce((n, row) => Math.max(n, row.id), cursor); },
    tick: async () => { ticks += 1; },
  };
  const errors: unknown[] = [];
  const stop = startHostLoops({ engine: engine as Engine, backend, code: 'ABCD', hostKey: 'key', clock, onError: (e) => errors.push(e) });
  await clock.advance(250);
  assert.equal(ticks, 1);
  await clock.advance(450);
  await flush();
  assert.deepEqual(pulls, [4]);
  assert.equal(errors.length, 1);
  await clock.advance(700);
  await flush();
  assert.deepEqual(pulls, [4, 4]);
  assert.equal(batches.length, 1);
  await clock.advance(700);
  await flush();
  assert.deepEqual(pulls, [4, 4, 5]);
  stop();
});

test('stop cancels both loops and a throttled clock jump causes one tick catch-up call', async () => {
  let now = 0;
  const sleepers: Array<() => void> = [];
  const clock: Clock = {
    now: () => now,
    scale: (ms) => ms,
    sleep: async () => new Promise<void>((resolve) => sleepers.push(resolve)),
  };
  const wakeAll = async (): Promise<void> => {
    now += 8000;
    const pending = sleepers.splice(0);
    for (const wake of pending) wake();
    await flush();
    await flush();
  };
  let pulls = 0;
  let ticks = 0;
  const backend = { hostPull: async () => { pulls += 1; return { now, players: [], actions: [] }; } } as unknown as Backend;
  const engine: LoopEngine = { pullAfter: () => 0, onActions: () => undefined, tick: async () => { ticks += 1; } };
  const stop = startHostLoops({ engine: engine as Engine, backend, code: 'ABCD', hostKey: 'key', clock, onError: () => undefined });
  await wakeAll();
  assert.equal(ticks, 1);
  assert.equal(pulls, 1);
  stop();
  await wakeAll();
  assert.equal(ticks, 1);
  assert.equal(pulls, 1);
});

test('a stored room with a null snapshot is reattached instead of creating another room', async () => {
  const calls: string[] = [];
  const backend = {
    hostLoad: async () => { calls.push('load'); return null; },
    hostPull: async (_code: string, _key: string, after: number) => {
      calls.push(`pull:${after}`);
      return { now: 1, players: [{ pid: 'p1', slot: 0, nick: 'Tala' }], actions: [] };
    },
    createRoom: async () => { calls.push('create'); return { code: 'WXYZ', hostKey: 'new' }; },
  } as unknown as Backend;
  const module = await import('../lib/useHost');
  const result = await module.resolveHostRoom(backend, { code: 'ABCD', hostKey: 'saved' }, 1);
  assert.deepEqual(calls, ['load', 'pull:0']);
  assert.equal(result.code, 'ABCD');
  assert.equal(result.hostKey, 'saved');
  assert.equal(result.snapshot, null);
  assert.deepEqual(result.players, [{ pid: 'p1', slot: 0, nick: 'Tala' }]);
});
