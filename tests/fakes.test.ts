import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeClock } from './fakes/fake-clock';
import { FakeBackend } from './fakes/fake-backend';
import { FakeNetwork } from './fakes/fake-network';
import { Recorder } from './fakes/recorder';
import { BackendError } from '../lib/contracts';
import type { Action } from '../lib/types';

const pid = (i: number): string => `pid-test-${i}`;

async function makeRoom(clock: FakeClock, backend: FakeBackend): Promise<{ code: string; hostKey: string }> {
  return backend.createRoom();
}

test('60 joins ok and the 61st throws full', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code } = await makeRoom(clock, backend);
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
  for (let i = 0; i < 60; i++) {
    const slot = await backend.joinRoom(code, pid(i), `nick${i}`);
    assert.equal(slot, i);
  }
  await assert.rejects(backend.joinRoom(code, pid(60), 'nick60'), (e: unknown) => e instanceof BackendError && e.code === 'full');
});

test('closed after closeLobby', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code, hostKey } = await backend.createRoom();
  await backend.joinRoom(code, pid(100), 'Tala');
  await backend.closeLobby(code, hostKey);
  await assert.rejects(backend.joinRoom(code, pid(101), 'Bituin'), (e: unknown) => e instanceof BackendError && e.code === 'closed');
});

test('dup_nick case-insensitive', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code } = await backend.createRoom();
  await backend.joinRoom(code, pid(200), 'Tala');
  await assert.rejects(backend.joinRoom(code, pid(201), 'tala'), (e: unknown) => e instanceof BackendError && e.code === 'dup_nick');
  await assert.rejects(backend.joinRoom(code, pid(202), ' TALA '), (e: unknown) => e instanceof BackendError && e.code === 'dup_nick');
});

test('same pid rejoin returns the same slot even when closed', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code, hostKey } = await backend.createRoom();
  const slot = await backend.joinRoom(code, pid(300), 'Tala');
  await backend.closeLobby(code, hostKey);
  const again = await backend.joinRoom(code, pid(300), 'Tala');
  assert.equal(again, slot);
});

test('hostPull(after) returns only newer rows in id order', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code, hostKey } = await backend.createRoom();
  await backend.joinRoom(code, pid(400), 'A');
  await backend.joinRoom(code, pid(401), 'B');
  await backend.submitAction(pid(400), { kind: 'hello' });
  await backend.submitAction(pid(401), { kind: 'hello' });
  await backend.submitAction(pid(400), { kind: 'bluff', r: 0 });
  const all = await backend.hostPull(code, hostKey, 0);
  assert.deepEqual(all.actions.map((a) => a.id), [1, 2, 3]);
  const tail = await backend.hostPull(code, hostKey, 2);
  assert.deepEqual(tail.actions.map((a) => a.id), [3]);
  assert.equal(all.actions[0]?.pid, pid(400));
  assert.equal(all.actions[0]?.kind, 'hello');
});

test('wrong key throws bad_key', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code, hostKey } = await backend.createRoom();
  assert.ok(hostKey.length > 0);
  await assert.rejects(backend.closeLobby(code, 'wrong'), (e: unknown) => e instanceof BackendError && e.code === 'bad_key');
  await assert.rejects(backend.hostPull(code, 'wrong', 0), (e: unknown) => e instanceof BackendError && e.code === 'bad_key');
  await assert.rejects(
    backend.hostSave(code, 'wrong', { code, hostKey, phase: 'lobby' } as never),
    (e: unknown) => e instanceof BackendError && e.code === 'bad_key',
  );
  await assert.rejects(backend.hostLoad(code, 'wrong'), (e: unknown) => e instanceof BackendError && e.code === 'bad_key');
});

test('[RF4] out-of-order commit: row 2 first, row 1 appears later', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock, { commitDelayMs: (id) => (id === 1 ? 2000 : 0) });
  const { code, hostKey } = await backend.createRoom();
  await backend.joinRoom(code, pid(500), 'A');
  await backend.joinRoom(code, pid(501), 'B');
  await backend.submitAction(pid(500), { kind: 'hello' });
  await backend.submitAction(pid(501), { kind: 'hello' });
  const first = await backend.hostPull(code, hostKey, 0);
  assert.deepEqual(first.actions.map((a) => a.id), [2]);
  await clock.advance(2000);
  const second = await backend.hostPull(code, hostKey, 0);
  assert.deepEqual(second.actions.map((a) => a.id), [1, 2]);
});

test('broadcast on grp-X-0 reaches only that channel and never the sender', async () => {
  const clock = new FakeClock();
  const net = new FakeNetwork(clock);
  let gotA = 0;
  let gotB = 0;
  let gotC = 0;
  let gotSender = 0;
  net.subscribe('a', 'grp-X-0', () => {
    gotA++;
  });
  net.subscribe('b', 'grp-X-0', () => {
    gotB++;
  });
  net.subscribe('c', 'grp-X-1', () => {
    gotC++;
  });
  const sender = net.playerTransport('sender');
  await sender.joinGroup('X', 0, () => {
    gotSender++;
  });
  await sender.sendChat('X', 0, { slot: 0, text: 'hi' });
  assert.equal(gotA, 1);
  assert.equal(gotB, 1);
  assert.equal(gotC, 0);
  assert.equal(gotSender, 0);
});

test('peakPerSecond counts 1 send + 4 deliveries as 5', async () => {
  const clock = new FakeClock();
  const net = new FakeNetwork(clock);
  for (let i = 0; i < 4; i++) {
    net.subscribe(`l${i}`, 'grp-Y-0', () => undefined);
  }
  const sender = net.playerTransport('sender-peak');
  await sender.sendChat('Y', 0, { slot: 0, text: 'hi' });
  assert.equal(net.events.length, 5);
  assert.equal(net.peakPerSecond(), 5);
});

test('dropNext drops exactly the requested deliveries', async () => {
  const clock = new FakeClock();
  const net = new FakeNetwork(clock);
  let gotA = 0;
  let gotB = 0;
  net.subscribe('a', 'grp-D-0', () => {
    gotA++;
  });
  net.subscribe('b', 'grp-D-0', () => {
    gotB++;
  });
  const sender = net.playerTransport('sender-drop');
  net.dropNext('a', 'chat', 2);
  await sender.sendChat('D', 0, { slot: 0, text: 'one' });
  await sender.sendChat('D', 0, { slot: 0, text: 'two' });
  await sender.sendChat('D', 0, { slot: 0, text: 'three' });
  assert.equal(gotB, 3);
  assert.equal(gotA, 1);
});

test('recorder helpers: before, forChannel, payloadsOf', async () => {
  const clock = new FakeClock();
  const net = new FakeNetwork(clock);
  const host = net.hostTransport();
  net.subscribe('x', 'room-R', () => undefined);
  await host.room('start', { nicks: [], grp: [] });
  await host.room('round_start', { r: 0 });
  const rec = new Recorder(net);
  assert.ok(rec.before('round_start').every((e) => e.event !== 'round_start'));
  assert.ok(rec.before('round_start').length >= 1);
  assert.ok(rec.forChannel('room-').length >= 2);
  const starts = rec.payloadsOf('start');
  assert.equal(starts.length, 2);
  for (const p of starts) assert.deepEqual(p, { nicks: [], grp: [] });
});

test('joinRoom with whitespace-only nick throws bad_nick', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code } = await backend.createRoom();
  await assert.rejects(backend.joinRoom(code, pid(600), '   '), (e: unknown) => e instanceof BackendError && e.code === 'bad_nick');
});

test('submitAction with unknown pid throws no_player', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  await backend.createRoom();
  await assert.rejects(
    backend.submitAction(pid(601), { kind: 'hello' }),
    (e: unknown) => e instanceof BackendError && e.code === 'no_player',
  );
});

test("submitAction with kind 'bogus' throws bad_kind", async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code } = await backend.createRoom();
  await backend.joinRoom(code, pid(602), 'A');
  await assert.rejects(
    backend.submitAction(pid(602), { kind: 'bogus' } as unknown as Action),
    (e: unknown) => e instanceof BackendError && e.code === 'bad_kind',
  );
});

test('submitAction with a payload whose JSON exceeds 400 chars throws too_big', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const { code } = await backend.createRoom();
  await backend.joinRoom(code, pid(603), 'A');
  const big = { kind: 'hello', big: 'x'.repeat(500) } as unknown as Action;
  await assert.rejects(backend.submitAction(pid(603), big), (e: unknown) => e instanceof BackendError && e.code === 'too_big');
});
