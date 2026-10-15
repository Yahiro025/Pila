import test from 'node:test';
import assert from 'node:assert/strict';
import { SendQueue, costOf } from '../lib/send';
import { FakeClock } from './fakes/fake-clock';
import { PACE } from '../lib/protocol';
import type { RawHostTransport, Audience } from '../lib/contracts';

const AUD: Audience = { players: 60, groupSizes: Array(12).fill(5) };
type Entry = { kind: 'room' | 'group' | 'priv'; ev: string; at: number; payload: unknown };

function setup(failRoom = 0) {
  const clock = new FakeClock(1_000_000);
  const log: Entry[] = []; const attempts = { room: 0 };
  let failures = failRoom;
  const raw: RawHostTransport = {
    room: async (ev, payload) => { attempts.room++; if (failures-- > 0) throw new Error('x'); log.push({ kind: 'room', ev, at: clock.now(), payload }); },
    group: async (_g, ev, payload) => { log.push({ kind: 'group', ev, at: clock.now(), payload }); },
    priv: async (_pid, ev, payload) => { log.push({ kind: 'priv', ev, at: clock.now(), payload }); },
  };
  const q = new SendQueue(raw, clock); q.setAudience(AUD);
  return { clock, log, q, attempts };
}
const cost = (l: Entry) => costOf(l.kind, AUD, 0);
function maxWindow(log: Entry[]) {
  let m = 0;
  for (const l of log) m = Math.max(m, log.filter((x) => x.at >= l.at && x.at < l.at + 1000).reduce((s, x) => s + cost(x), 0));
  return m;
}

test('costOf', () => { assert.equal(costOf('room', AUD), 61); assert.equal(costOf('group', AUD, 3), 6); assert.equal(costOf('priv', AUD), 2); });
test('privates are at least 25 ms apart', async () => {
  const { clock, log, q } = setup();
  for (let i = 0; i < 5; i++) void q.priv('p' + i, 'role', { r: 0, role: 'I' });
  await clock.advance(2000);
  assert.equal(log.length, 5);
  for (let i = 1; i < log.length; i++) assert.ok(log[i]!.at - log[i - 1]!.at >= PACE.PRIVATE_GAP_MS);
});
test('60 privates take at least 59 x 25 ms', async () => {
  const { clock, log, q } = setup();
  for (let i = 0; i < 60; i++) void q.priv('p' + i, 'role', { r: 0, role: 'I' });
  await clock.advance(10_000);
  assert.equal(log.length, 60);
  assert.ok(log[59]!.at - log[0]!.at >= 59 * PACE.PRIVATE_GAP_MS);
});
test('two room messages are at least 1200 ms apart even with a private between', async () => {
  const { clock, log, q } = setup();
  void q.room('start', { nicks: [], grp: [] });
  void q.priv('a', 'role', { r: 0, role: 'I' });
  void q.room('round_start', { r: 0, t0: 0, wr: 1, wa: 1, wm: 1, wc: 1 });
  await clock.advance(10_000);
  const rooms = log.filter((l) => l.kind === 'room');
  assert.equal(rooms.length, 2);
  assert.ok(rooms[1]!.at - rooms[0]!.at >= PACE.ROOM_GAP_MS);
});
test('[RF5] round start: 60 privates, room, 12 groups stay within the 90 budget; FIFO order holds', async () => {
  const { clock, log, q } = setup();
  for (let i = 0; i < 60; i++) void q.priv('p' + i, 'role', { r: 0, role: 'I' });
  void q.room('round_start', { r: 0, t0: 0, wr: 1, wa: 1, wm: 1, wc: 1 });
  for (let g = 0; g < 12; g++) void q.group(g, 'order', { r: 0, order: [] });
  await clock.advance(30_000);
  assert.equal(log.length, 73);
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
  const room = log.findIndex((l) => l.kind === 'room');
  assert.ok(log.slice(0, room).every((l) => l.kind === 'priv'));
  assert.ok(log.slice(room + 1).every((l) => l.kind === 'group'));
  assert.ok(log[72]!.at - log[room]!.at <= 2500);
});
test('[RF5] lobby close: 60 you privates then start stays within budget', async () => {
  const { clock, log, q } = setup();
  for (let i = 0; i < 60; i++) void q.priv('p' + i, 'you', { slot: i, g: i % 12 });
  void q.room('start', { nicks: [], grp: [] });
  await clock.advance(30_000);
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
  assert.equal(log[log.length - 1]!.kind, 'room');
});
test('[RF5] puzzle start: room then 12 puzzle group messages stay within budget', async () => {
  const { clock, log, q } = setup();
  void q.room('puzzle_start', { p: 0, t0: 0, dur: 1, wans: 1 });
  for (let g = 0; g < 12; g++) void q.group(g, 'puzzle', { p: 0, names: [], ops: [], ask: 'front', opts: [] });
  await clock.advance(30_000);
  assert.equal(log.length, 13);
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
});
test('group messages are at least 25 ms apart', async () => {
  const { clock, log, q } = setup();
  for (let g = 0; g < 12; g++) void q.group(g, 'order', { r: 0, order: [] });
  await clock.advance(5000);
  for (let i = 1; i < log.length; i++) assert.ok(log[i]!.at - log[i - 1]!.at >= PACE.GROUP_GAP_MS);
});
test('[RF5] a chat-opening room send owns its second: 4 lines then accuse_open', async () => {
  const { clock, log, q } = setup();
  for (let g = 0; g < 4; g++) void q.group(g, 'line', { r: 0, order: [], at: 0 });
  void q.room('accuse_open', { r: 0, t0: 0, dur: 15000 });
  await clock.advance(30_000);
  assert.equal(log.length, 5);
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
  const lines = log.filter((l) => l.ev === 'line');
  assert.equal(lines.length, 4);
  const open = log[4]!;
  assert.equal(open.kind, 'room');
  assert.equal(open.ev, 'accuse_open');
  assert.ok(
    open.at - lines[3]!.at >= 1000,
    `accuse_open at ${open.at} only ${open.at - lines[3]!.at} ms after the last line at ${lines[3]!.at}`,
  );
  // four line groups alone (24 events) would have fitted under the budget; the opener still waits.
  assert.equal(maxWindow(log), costOf('room', AUD));
});
test('[RF5] a chat-opening room send owns its second: puzzle_start after 4 lines', async () => {
  const { clock, log, q } = setup();
  for (let g = 0; g < 4; g++) void q.group(g, 'line', { r: 0, order: [], at: 0 });
  void q.room('puzzle_start', { p: 0, t0: 0, dur: 1, wans: 1 });
  await clock.advance(30_000);
  assert.equal(log.length, 5);
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
  const lines = log.filter((l) => l.ev === 'line');
  const open = log[4]!;
  assert.equal(open.ev, 'puzzle_start');
  assert.ok(open.at - lines[3]!.at >= 1000);
});
test('[RF5] the empty-window rule is limited to the two chat-opening room messages', async () => {
  const { clock, log, q } = setup();
  for (let g = 0; g < 4; g++) void q.group(g, 'line', { r: 0, order: [], at: 0 });
  void q.room('result', { r: 0, s: [], d: [], top: [], rk: [], mv: [], tot: [] });
  await clock.advance(30_000);
  assert.equal(log.length, 5);
  assert.ok(log[4]!.at - log[3]!.at < 1000, 'result is not a window opener');
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
});
test('payload factory runs once, at send time, and the promise resolves with the send time', async () => {
  const { clock, q } = setup();
  void q.room('start', { nicks: [], grp: [] });
  let calls = 0; let seen = 0;
  const p = q.room('round_start', () => { calls++; seen = clock.now(); return { r: 0, t0: clock.now(), wr: 1, wa: 1, wm: 1, wc: 1 }; });
  await clock.advance(10_000);
  const at = await p;
  assert.equal(calls, 1); assert.equal(at, seen); assert.ok(at >= 1_000_000 + PACE.ROOM_GAP_MS);
});
test('a send that fails every attempt rejects after SEND_RETRIES retries and the queue continues (D43)', async () => {
  const { clock, log, q, attempts } = setup(PACE.SEND_RETRIES + 1);
  const p = q.room('start', { nicks: [], grp: [] });
  let rejected = false; p.catch(() => { rejected = true; });
  void q.priv('a', 'role', { r: 0, role: 'I' });
  await clock.advance(10_000);
  assert.equal(rejected, true); assert.equal(attempts.room, PACE.SEND_RETRIES + 1);
  assert.ok(log.some((l) => l.kind === 'priv'));
  assert.ok(!log.some((l) => l.kind === 'room'));
});
test('a send that succeeds on the last retry resolves and is logged once', async () => {
  const { clock, log, q, attempts } = setup(PACE.SEND_RETRIES);
  const p = q.room('start', { nicks: [], grp: [] });
  await clock.advance(10_000);
  await p;
  assert.equal(attempts.room, PACE.SEND_RETRIES + 1);
  assert.equal(log.filter((l) => l.kind === 'room').length, 1);
});
test('idle resolves when the queue is empty', async () => {
  const { clock, q } = setup();
  void q.priv('a', 'role', { r: 0, role: 'I' });
  let done = false; void q.idle().then(() => { done = true; });
  await clock.advance(1000);
  assert.equal(done, true);
});
