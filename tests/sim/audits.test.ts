// Task 2.4 — audit unit tests with fabricated logs. These MUST PASS now
// (they do not need the engine): a leaked `s` is reported, two room
// messages 500 ms apart are reported, and a `line` event is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeClock } from '../fakes/fake-clock';
import { FakeNetwork } from '../fakes/fake-network';
import type { NetEvent } from '../fakes/fake-network';
import type { Engine } from '../../lib/contracts';
import type { GameLog } from './harness';
import { auditPacing, auditSecrecy } from './audits';

function stubEngine(): Engine {
  return {
    onActions: () => {},
    pullAfter: () => 0,
    tick: () => Promise.resolve(),
    startGame: () => Promise.resolve(),
    pause: () => {},
    resume: () => {},
    skip: () => {},
    setChat: (_on: boolean) => {},
    getView: () => {
      throw new Error('stub engine has no view');
    },
    getState: () => {
      throw new Error('stub engine has no state');
    },
    subscribe: () => () => {},
  };
}

function makeLog(net: FakeNetwork, events: NetEvent[]): GameLog {
  for (const e of events) net.events.push(e);
  return {
    net,
    engine: stubEngine(),
    slots: [0, 1, 2, 3, 4],
    pids: ['p0', 'p1', 'p2', 'p3', 'p4'],
    seen: new Map(),
    snapshotBytes: [],
    finalPayload: null,
    simSeconds: 0,
    awaitingNextAt: null,
    hostResumeAt: null,
    results: [],
  };
}

const send = (at: number, channel: string, event: string, payload: unknown): NetEvent => ({
  at,
  kind: 'send',
  channel,
  event,
  payload,
});

test('a fabricated log with a leaked `s` before result is reported', () => {
  const net = new FakeNetwork(new FakeClock());
  const log = makeLog(net, [
    send(1000, 'room-ABCD', 'round_start', { r: 0, t0: 1000, wr: 1, wa: 1, wm: 1, wc: 1 }),
    send(2000, 'room-ABCD', 'accuse_open', { r: 0, t0: 2000, dur: 15000 }),
    // Leak: a room message before the result carries the Sumingit slot.
    send(3000, 'room-ABCD', 'round_start', { r: 0, t0: 1000, s: [2] }),
  ]);
  const violations = auditSecrecy(log);
  assert.ok(
    violations.some((m) => m.includes("'s'")),
    `expected an 's' leak report, got: ${JSON.stringify(violations)}`,
  );
});

test('a fabricated pacing log with two room messages 500 ms apart is reported', () => {
  const net = new FakeNetwork(new FakeClock());
  const log = makeLog(net, [
    send(1000, 'room-ABCD', 'start', { nicks: ['a'], grp: [0] }),
    send(1500, 'room-ABCD', 'round_start', { r: 0, t0: 1500, wr: 1, wa: 1, wm: 1, wc: 1 }),
  ]);
  const violations = auditPacing(log);
  assert.ok(
    violations.some((m) => m.includes('1200')),
    `expected a room-gap report, got: ${JSON.stringify(violations)}`,
  );
});

test('a log with only a `line` event is not reported (D32 allowed exception)', () => {
  const net = new FakeNetwork(new FakeClock());
  const log = makeLog(net, [
    send(1000, 'room-ABCD', 'round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }),
    send(2000, 'grp-ABCD-0', 'order', { r: 0, order: [0, 1, 2, 3, 4] }),
    send(9000, 'grp-ABCD-0', 'line', { r: 0, order: [0, 2, 1, 3, 4], at: 1 }),
  ]);
  assert.deepEqual(auditSecrecy(log), []);
});

test('a puzzle payload containing `right` is reported', () => {
  const net = new FakeNetwork(new FakeClock());
  const log = makeLog(net, [
    send(1000, 'grp-ABCD-0', 'puzzle', { p: 0, names: [0, 1], ops: [], ask: 'front', opts: [], right: 2 }),
  ]);
  assert.ok(
    auditSecrecy(log).some((m) => m.includes("'right'")),
    'expected a right-leak report',
  );
});

test('a sync carrying a result outside the result step is reported; at result it is quiet', () => {
  const net = new FakeNetwork(new FakeClock());
  const early = makeLog(net, [
    send(1000, 'p-p2', 'sync', { phase: 'round', step: 'accuse', result: { r: 0 } }),
  ]);
  assert.ok(
    auditSecrecy(early).some((m) => m.includes('result')),
    'expected a premature-result report',
  );
  const net2 = new FakeNetwork(new FakeClock());
  const atResult = makeLog(net2, [
    send(1000, 'p-p2', 'sync', { phase: 'round', step: 'result', result: { r: 0 } }),
  ]);
  assert.deepEqual(auditSecrecy(atResult), []);
});

test('role S on a public channel is reported', () => {
  const net = new FakeNetwork(new FakeClock());
  const log = makeLog(net, [send(1000, 'room-ABCD', 'role', { r: 0, role: 'S' })]);
  assert.ok(
    auditSecrecy(log).some((m) => m.includes("'S'")),
    'expected an S-on-public-channel report',
  );
});

test('role I sent to the actual Sumingit is reported', () => {
  const net = new FakeNetwork(new FakeClock());
  const log = makeLog(net, [
    send(500, 'room-ABCD', 'start', { nicks: ['a', 'b', 'c', 'd', 'e'], grp: [0, 1, 0, 1, 0] }),
    send(1000, 'p-p2', 'role', { r: 0, role: 'I' }),
  ]);
  log.results.push({
    kind: 'result',
    payload: { r: 0, s: [2], d: [], top: [], rk: [], mv: [], tot: [] },
  });
  assert.ok(
    auditSecrecy(log).some((m) => m.includes('role') && m.includes('expected S')),
    'expected an incorrect Inspector role report for the actual Sumingit',
  );
});

test('payload limit uses UTF-8 byte size, not JavaScript string length', () => {
  const net = new FakeNetwork(new FakeClock());
  const log = makeLog(net, [
    send(1000, 'room-ABCD', 'start', { text: 'é'.repeat(3100) }),
  ]);
  assert.ok(
    auditPacing(log).some((m) => m.includes('payload') && m.includes('bytes')),
    'expected a payload exceeding 6 KiB in UTF-8 to be reported',
  );
});

test('an empty log is clean for both audits', () => {
  const net = new FakeNetwork(new FakeClock());
  const log = makeLog(net, []);
  assert.deepEqual(auditSecrecy(log), []);
  assert.deepEqual(auditPacing(log), []);
});
