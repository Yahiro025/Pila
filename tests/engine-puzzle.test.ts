import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeClock } from './fakes/fake-clock';
import { FakeNetwork } from './fakes/fake-network';
import { SendQueue } from '../lib/send';
import { mulberry32 } from '../lib/rng';
import { puzzleDriver } from '../lib/engine/puzzle';
import { finalDriver } from '../lib/engine/final';
import { scorePuzzle } from '../lib/score';
import { rankSlots, topN } from '../lib/rank';
import { applyOps } from '../lib/puzzle';
import { T } from '../lib/protocol';
import type { EventMap, PuzzleResultPayload } from '../lib/protocol';
import type { EngineCtx, HostSender, Payload } from '../lib/contracts';
import type { ActionRow, HostState, Slot } from '../lib/types';

function makeState(n: number, speed: number): HostState {
  const slots: Slot[] = Array.from({ length: n }, (_, i) => i);
  const G = Math.max(2, Math.round(n / 5));
  const players = slots.map((s) => ({ pid: 'p' + s, slot: s, nick: 'n' + s }));
  const groups = Array.from({ length: G }, (_, g) => {
    const members = slots.filter((s) => s % G === g);
    return {
      g,
      members,
      sumingit: -1 as Slot | -1,
      order: members.slice(),
      after: members.slice(),
      cutAt: null as number | null,
      cutTime: null as number | null,
      accuse: {} as HostState['groups'][number]['accuse'],
    };
  });
  return {
    code: 'ABCD',
    hostKey: 'k',
    phase: 'puzzle',
    step: 'watch',
    r: 0,
    fairRound: 0,
    used: [],
    players,
    groups,
    puzzles: [],
    score: Array(n).fill(0),
    prevRank: [],
    lastActionId: 0,
    chatOn: true,
    drawnRound: -1,
    drawnPuzzles: false,
    sentStart: false,
    stepStart: 0,
    deadline: 0,
    galawStart: 0,
    accuseOpenAt: 0,
    accuseDur: 0,
    answerOpenAt: 0,
    pzAnswers: {},
    pzAt: {},
    recentIds: [],
    pauseRequested: false,
    paused: false,
    awaitingNext: false,
    speed,
    lastResult: null,
    helloSeen: {},
  };
}

interface Harness {
  ctx: EngineCtx;
  clock: FakeClock;
  net: FakeNetwork;
  send: SendQueue;
  changedCalls: number;
  persistAt: number[];
  persistedResults: Array<PuzzleResultPayload | null>;
}

function makeHarness(n: number, speed = 1, seed = 7): Harness {
  const clock = new FakeClock(1_000_000, speed);
  const net = new FakeNetwork(clock);
  const send = new SendQueue(net.hostTransport(), clock);
  const st = makeState(n, speed);
  send.setAudience({ players: n, groupSizes: st.groups.map((g) => g.members.length) });
  const rng = mulberry32(seed);
  const h: Harness = {
    ctx: null as unknown as EngineCtx,
    clock,
    net,
    send,
    changedCalls: 0,
    persistAt: [],
    persistedResults: [],
  };
  const pidToSlot = new Map<string, Slot>();
  const slotToPid = new Map<Slot, string>();
  for (const p of st.players) {
    pidToSlot.set(p.pid, p.slot);
    slotToPid.set(p.slot, p.pid);
  }
  h.ctx = {
    st,
    clock,
    send,
    rng,
    speed,
    changed() {
      h.changedCalls += 1;
    },
    async persist() {
      h.persistAt.push(clock.now());
      const last = st.lastResult;
      h.persistedResults.push(last !== null && 'p' in last ? JSON.parse(JSON.stringify(last)) as PuzzleResultPayload : null);
    },
    slotOf(pid: string) {
      return pidToSlot.get(pid);
    },
    pidOf(slot: Slot) {
      return slotToPid.get(slot);
    },
    async critical<T>(fn: () => Promise<T>, fallback: () => T): Promise<T> {
      try {
        return await fn();
      } catch {
        return fallback();
      }
    },
  };
  return h;
}

async function enterWatch(h: Harness, opts?: { restore?: boolean }): Promise<void> {
  const p = puzzleDriver.enter(h.ctx, 'watch', opts);
  await h.clock.advance(2000);
  await p;
}

async function enterAnswer(h: Harness, opts?: { restore?: boolean }): Promise<void> {
  await puzzleDriver.enter(h.ctx, 'answer', opts);
}

async function enterResult(h: Harness, opts?: { restore?: boolean }): Promise<void> {
  const p = puzzleDriver.enter(h.ctx, 'result', opts);
  await h.clock.advance(2000);
  await p;
}

function ansRow(id: number, slot: Slot, p: number, pick: unknown, at: number): ActionRow {
  return { id, pid: 'p' + slot, kind: 'answer', payload: { kind: 'answer', p, pick: pick as number }, created_at: at };
}

function roomPayloads(h: Harness, event: string): unknown[] {
  return h.net.events.filter((e) => e.event === event && e.kind === 'send').map((e) => e.payload);
}

function groupPayloads(h: Harness, event: string): unknown[] {
  return h.net.events.filter((e) => e.event === event && e.kind === 'send' && e.channel.startsWith('grp-')).map((e) => e.payload);
}

test('st.r starts at 0 and puzzle_start carries p 0', async () => {
  const h = makeHarness(10);
  assert.equal(h.ctx.st.r, 0);
  await enterWatch(h);
  assert.equal(h.ctx.st.r, 0);
  const starts = roomPayloads(h, 'puzzle_start') as Array<{ p: number }>;
  assert.equal(starts.length, 1);
  assert.equal(starts[0]?.p, 0);
});

test('puzzle_start keeps the watch intro unscaled and scales operations and answer', async () => {
  const opsLens = [1, 3, 5];
  for (let r = 0; r < 3; r++) {
    const h = makeHarness(10);
    h.ctx.st.r = r;
    await enterWatch(h);
    const starts = roomPayloads(h, 'puzzle_start') as Array<{ p: number; dur: number; wans: number }>;
    assert.equal(starts.length, 1);
    const ops = opsLens[r] as number;
    assert.equal(starts[0]?.dur, T.PUZ_WATCH_MS + T.PUZ_STEP_MS * ops + T.PUZ_ANSWER_MS);
    assert.equal(starts[0]?.wans, T.PUZ_ANSWER_MS);
  }
});

test('speed 0.4 keeps puzzle watch intro while scaling operations and answer', async () => {
  const h = makeHarness(10, 0.4);
  await enterWatch(h);
  const starts = roomPayloads(h, 'puzzle_start') as Array<{ dur: number; wans: number }>;
  assert.equal(starts[0]?.dur, T.PUZ_WATCH_MS + 0.4 * (T.PUZ_STEP_MS + T.PUZ_ANSWER_MS));
  assert.equal(starts[0]?.wans, 0.4 * T.PUZ_ANSWER_MS);
});

test('puzzle group payloads never contain right', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  const payloads = groupPayloads(h, 'puzzle') as Array<Record<string, unknown>>;
  assert.ok(payloads.length >= 2);
  for (const pl of payloads) {
    assert.ok(!('right' in pl), 'group puzzle sends never contain right');
    assert.ok(Array.isArray(pl['opts']));
  }
});

test('[RF1] group sizes 4, 5 and 6 produce valid puzzles', async () => {
  for (const n of [8, 10, 12]) {
    const h = makeHarness(n);
    await enterWatch(h);
    for (let g = 0; g < h.ctx.st.groups.length; g++) {
      const pz = h.ctx.st.puzzles[g]?.[0];
      assert.ok(pz !== undefined);
      assert.equal(pz.opts.length, 4);
      assert.equal(new Set(pz.opts.map((o) => JSON.stringify(o))).size, 4);
      for (const o of pz.opts) assert.equal(new Set(o).size, o.length);
      assert.ok(pz.right >= 0 && pz.right < 4);
      const fin = applyOps(pz.names, pz.ops);
      const truth = pz.ask === 'front' ? [fin[0] as Slot] : pz.ask === 'rear' ? [fin[fin.length - 1] as Slot] : fin;
      assert.deepEqual(pz.opts[pz.right], truth);
    }
  }
});

test('answer window times: answerOpenAt = t0+dur-wans, watch deadline = answerOpenAt', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  const starts = roomPayloads(h, 'puzzle_start') as Array<{ t0: number; dur: number; wans: number }>;
  const s0 = starts[0] as { t0: number; dur: number; wans: number };
  assert.equal(h.ctx.st.answerOpenAt, s0.t0 + s0.dur - s0.wans);
  assert.equal(h.ctx.st.deadline, h.ctx.st.answerOpenAt);
  await enterAnswer(h);
  assert.equal(h.ctx.st.deadline, h.ctx.st.answerOpenAt + T.PUZ_ANSWER_MS);
});

test('watch to answer at deadline; answer to result at deadline', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  assert.equal(await puzzleDriver.tick(h.ctx), 'idle');
  await h.clock.advance(6000);
  assert.equal(await puzzleDriver.tick(h.ctx), 'advanced');
  assert.equal(h.ctx.st.step, 'answer');
  assert.equal(await puzzleDriver.tick(h.ctx), 'idle');
  await h.clock.advance(20000);
  assert.equal(await puzzleDriver.tick(h.ctx), 'advanced');
  assert.equal(h.ctx.st.step, 'result');
  assert.equal(h.ctx.st.deadline, h.clock.now() + T.PUZ_RESULT_MS);
});

test('first answer wins; second answer with larger created_at ignored', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await h.clock.advance(6000);
  await puzzleDriver.tick(h.ctx);
  assert.equal(h.ctx.st.step, 'answer');
  const open = h.ctx.st.answerOpenAt;
  puzzleDriver.onAction(h.ctx, ansRow(1, 0, 0, 1, open + 1000));
  puzzleDriver.onAction(h.ctx, ansRow(2, 0, 0, 2, open + 2000));
  assert.equal(h.ctx.st.pzAnswers[0], 1);
});

test('second answer with smaller created_at replaces (first wins by created_at)', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await h.clock.advance(6000);
  await puzzleDriver.tick(h.ctx);
  const open = h.ctx.st.answerOpenAt;
  puzzleDriver.onAction(h.ctx, ansRow(1, 1, 0, 2, open + 2000));
  puzzleDriver.onAction(h.ctx, ansRow(2, 1, 0, 0, open + 500));
  assert.equal(h.ctx.st.pzAnswers[1], 0);
});

test('invalid options 4, -1, 1.5, a are ignored', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await h.clock.advance(6000);
  await puzzleDriver.tick(h.ctx);
  const open = h.ctx.st.answerOpenAt;
  const bad: unknown[] = [4, -1, 1.5, 'a'];
  bad.forEach((pick, i) => {
    puzzleDriver.onAction(h.ctx, ansRow(10 + i, i, 0, pick, open + 1000));
  });
  for (let i = 0; i < 4; i++) assert.equal(h.ctx.st.pzAnswers[i], undefined);
});

test('stale p ignored; answers after the deadline ignored', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await h.clock.advance(6000);
  await puzzleDriver.tick(h.ctx);
  const open = h.ctx.st.answerOpenAt;
  const deadline = h.ctx.st.deadline;
  puzzleDriver.onAction(h.ctx, ansRow(1, 0, 1, 0, open + 1000));
  assert.equal(h.ctx.st.pzAnswers[0], undefined);
  puzzleDriver.onAction(h.ctx, ansRow(2, 1, 0, 0, deadline + 1));
  assert.equal(h.ctx.st.pzAnswers[1], undefined);
});

test('answers created before the window and malformed payloads are ignored', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await enterAnswer(h);
  const openAt = h.ctx.st.answerOpenAt;
  const beforeOpen = ansRow(40, 0, 0, 2, openAt - 1);
  puzzleDriver.onAction(h.ctx, beforeOpen);
  const malformed = {
    id: 41,
    pid: 'p1',
    kind: 'answer',
    payload: null,
    created_at: openAt,
  } as unknown as ActionRow;
  assert.doesNotThrow(() => puzzleDriver.onAction(h.ctx, malformed));
  assert.equal(h.ctx.st.pzAnswers[0], undefined);
  assert.equal(h.ctx.st.pzAnswers[1], undefined);
});

test('early end when every player answered', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await h.clock.advance(6000);
  await puzzleDriver.tick(h.ctx);
  assert.equal(h.ctx.st.step, 'answer');
  const open = h.ctx.st.answerOpenAt;
  for (let s = 0; s < 10; s++) puzzleDriver.onAction(h.ctx, ansRow(100 + s, s, 0, 0, open + 500));
  assert.equal(await puzzleDriver.tick(h.ctx), 'advanced');
  assert.equal(h.ctx.st.step, 'result');
});

test('scores are +150 / 0 and equal scorePuzzle', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await h.clock.advance(6000);
  await puzzleDriver.tick(h.ctx);
  const open = h.ctx.st.answerOpenAt;
  const g0 = h.ctx.st.groups[0] as { members: Slot[] };
  const right = h.ctx.st.puzzles[0]?.[0]?.right as number;
  const wrong = (right + 1) % 4;
  puzzleDriver.onAction(h.ctx, ansRow(1, g0.members[0] as Slot, 0, right, open + 100));
  puzzleDriver.onAction(h.ctx, ansRow(2, g0.members[1] as Slot, 0, wrong, open + 200));
  await enterResult(h);
  const payloads = roomPayloads(h, 'puzzle_result') as Array<{ p: number; ans: number[]; d: number[] }>;
  assert.deepEqual(h.persistedResults.at(-1), h.ctx.st.lastResult, 'scored snapshot is persisted before puzzle_result broadcast');
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0]?.p, 0);
  assert.equal(payloads[0]?.d[g0.members[0] as Slot], 150);
  assert.equal(payloads[0]?.d[g0.members[1] as Slot], 0);
  const picks: Record<Slot, number | undefined> = {};
  picks[g0.members[0] as Slot] = right;
  picks[g0.members[1] as Slot] = wrong;
  const expected = scorePuzzle(g0.members, right, picks);
  for (const m of g0.members) assert.equal(payloads[0]?.d[m], expected[m]);
});

test('no chat_toggle is ever sent by puzzle or final drivers', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await h.clock.advance(6000);
  await puzzleDriver.tick(h.ctx);
  const open = h.ctx.st.answerOpenAt;
  for (let s = 0; s < 10; s++) puzzleDriver.onAction(h.ctx, ansRow(200 + s, s, 0, 0, open + 500));
  await puzzleDriver.tick(h.ctx);
  await h.clock.advance(7000);
  const t1 = puzzleDriver.tick(h.ctx);
  await h.clock.advance(2000);
  await t1;
  const f = finalDriver.enter(h.ctx, 'result');
  await h.clock.advance(2000);
  await f;
  assert.deepEqual(h.net.events.filter((e) => e.event === 'chat_toggle'), []);
});

test('[RF3] restore during watch reuses the persisted puzzles', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  const before = JSON.stringify(h.ctx.st.puzzles);
  const sentBefore = h.net.events.length;
  h.ctx.st.sentStart = true;
  const eventCount = h.net.events.length;
  await puzzleDriver.enter(h.ctx, 'watch', { restore: true });
  assert.equal(JSON.stringify(h.ctx.st.puzzles), before);
  assert.equal(h.net.events.length, eventCount);
  assert.ok(sentBefore > 0);
  h.ctx.st.sentStart = false;
  const rp = puzzleDriver.enter(h.ctx, 'watch', { restore: true });
  await h.clock.advance(2000);
  await rp;
  assert.equal(JSON.stringify(h.ctx.st.puzzles), before);
  assert.ok(h.net.events.length > eventCount);
});

test('[RF3] restore during result resends lastResult without rescoring', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  await h.clock.advance(6000);
  await puzzleDriver.tick(h.ctx);
  const open = h.ctx.st.answerOpenAt;
  for (let s = 0; s < 10; s++) puzzleDriver.onAction(h.ctx, ansRow(300 + s, s, 0, 0, open + 500));
  await puzzleDriver.tick(h.ctx);
  const scoreBefore = h.ctx.st.score.slice();
  const resultsBefore = roomPayloads(h, 'puzzle_result').length;
  h.ctx.st.sentStart = true;
  await puzzleDriver.enter(h.ctx, 'result', { restore: true });
  assert.deepEqual(h.ctx.st.score, scoreBefore);
  assert.equal(roomPayloads(h, 'puzzle_result').length, resultsBefore);
  h.ctx.st.sentStart = false;
  const p = puzzleDriver.enter(h.ctx, 'result', { restore: true });
  await h.clock.advance(2000);
  await p;
  assert.deepEqual(h.ctx.st.score, scoreBefore);
  assert.equal(roomPayloads(h, 'puzzle_result').length, resultsBefore + 1);
});

test('result advances to next puzzle, done after puzzle 2', async () => {
  const h = makeHarness(6);
  await enterWatch(h);
  // cross the watch deadline, then the answer deadline: both come from the driver's own clock,
  // so the advances follow T.PUZ_WATCH_MS / T.PUZ_STEP_MS / T.PUZ_ANSWER_MS instead of a fixed sum
  await h.clock.advance(Math.max(0, h.ctx.st.deadline - h.clock.now()));
  await puzzleDriver.tick(h.ctx);
  assert.equal(h.ctx.st.step, 'answer');
  await h.clock.advance(Math.max(0, h.ctx.st.deadline - h.clock.now()));
  const toResult = puzzleDriver.tick(h.ctx);
  await h.clock.advance(2000);
  await toResult;
  assert.equal(h.ctx.st.step, 'result');
  await h.clock.advance(Math.max(0, h.ctx.st.deadline - h.clock.now()));
  const t2 = puzzleDriver.tick(h.ctx);
  await h.clock.advance(3000);
  const r1 = await t2;
  assert.equal(r1, 'advanced');
  assert.equal(h.ctx.st.r, 1);
  assert.equal(h.ctx.st.step, 'watch');
  h.ctx.st.r = 2;
  h.ctx.st.step = 'result';
  h.ctx.st.sentStart = true;
  h.ctx.st.deadline = h.clock.now() - 1;
  assert.equal(await puzzleDriver.tick(h.ctx), 'done');
});

test('[D43] a rejected puzzle group send warns and still sets the answer window', async () => {
  const h = makeHarness(10);
  const rooms: string[] = [];
  const failing: HostSender = {
    async room<K extends keyof EventMap>(event: K, _payload: Payload<EventMap[K]>): Promise<number> {
      rooms.push(String(event));
      return h.clock.now();
    },
    async group<K extends keyof EventMap>(_g: number, _event: K, _payload: Payload<EventMap[K]>): Promise<number> {
      throw new Error('group send failed');
    },
    async priv<K extends keyof EventMap>(_pid: string, _event: K, _payload: Payload<EventMap[K]>): Promise<number> {
      throw new Error('private send failed');
    },
    setAudience(): void {},
    async idle(): Promise<void> {},
  };
  const ctx2: EngineCtx = { ...h.ctx, send: failing };
  const p = puzzleDriver.enter(ctx2, 'watch');
  await h.clock.advance(2000);
  await p;
  assert.deepEqual(rooms, ['puzzle_start'], 'puzzle_start is still sent through critical');
  const st = ctx2.st;
  assert.equal(st.sentStart, true);
  assert.ok(st.stepStart > 0, 'the step clock was set by the critical puzzle_start send');
  assert.equal(st.answerOpenAt - st.stepStart, T.PUZ_WATCH_MS + T.PUZ_STEP_MS);
  assert.equal(st.deadline, st.answerOpenAt);
  assert.equal(h.net.events.length, 0, 'nothing reached the network');
  await h.clock.advance(Math.max(0, st.deadline - h.clock.now()) - 1);
  assert.equal(await puzzleDriver.tick(ctx2), 'idle');
  await h.clock.advance(1);
  assert.equal(await puzzleDriver.tick(ctx2), 'advanced');
  assert.equal(st.step, 'answer');
  assert.equal(st.deadline, st.answerOpenAt + T.PUZ_ANSWER_MS);
});

test('skip sets deadline to now', async () => {
  const h = makeHarness(10);
  await enterWatch(h);
  puzzleDriver.skip(h.ctx);
  assert.equal(h.ctx.st.deadline, h.clock.now());
  assert.equal(await puzzleDriver.tick(h.ctx), 'advanced');
});

test('draw persists before sends', async () => {
  const h = makeHarness(10);
  assert.deepEqual(h.persistAt, []);
  await enterWatch(h);
  assert.ok(h.persistAt.length >= 1);
  const firstSend = h.net.events.find((e) => e.kind === 'send');
  assert.ok(firstSend !== undefined);
  assert.ok((h.persistAt[0] as number) <= (firstSend as { at: number }).at);
});

test('T constants keep presentation windows long and active puzzle timings unchanged', () => {
  // informational windows: role card, memorize countdown, results, puzzle watch and steps
  assert.equal(T.ROLE_MS, 6000);
  assert.equal(T.MEMORIZE_STEP_MS, 1500);
  assert.equal(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS, 6000);
  assert.equal(T.ROUND_RESULT_MS, 10000);
  assert.equal(T.PUZ_WATCH_MS, 5000);
  assert.equal(T.PUZ_STEP_MS, 2200);
  assert.equal(T.PUZ_RESULT_MS, 10000);
  // gameplay windows keep their pace
  assert.equal(T.GALAW_MS, 8000);
  assert.equal(T.CUT_SHOW_MS, 1500);
  assert.equal(T.ACCUSE_MS, 15000);
  assert.equal(T.PUZ_ANSWER_MS, 15000);
  assert.equal(T.MEMORIZE_STEPS, 4);
  assert.equal(T.PUZ_WATCH_MS + T.PUZ_STEP_MS * 1 + T.PUZ_ANSWER_MS, 5000 + 2200 + 15000);
  assert.equal(T.PUZ_WATCH_MS + T.PUZ_STEP_MS * 3 + T.PUZ_ANSWER_MS, 5000 + 6600 + 15000);
  assert.equal(T.PUZ_WATCH_MS + T.PUZ_STEP_MS * 5 + T.PUZ_ANSWER_MS, 5000 + 11000 + 15000);
});

test('final podium equals top 3 by rankSlots with lower-slot tie-break and has tot', async () => {
  const h = makeHarness(6);
  h.ctx.st.score = [100, 300, 300, 50, 200, 0];
  h.ctx.st.step = 'result';
  h.ctx.st.sentStart = false;
  const p = finalDriver.enter(h.ctx, 'result');
  await h.clock.advance(2000);
  await p;
  const finals = roomPayloads(h, 'final') as Array<{ podium: Array<[Slot, number]>; rk: number[]; tot: number[] }>;
  assert.equal(finals.length, 1);
  assert.deepEqual(finals[0]?.podium, topN([100, 300, 300, 50, 200, 0], 3));
  assert.deepEqual(finals[0]?.podium, [[1, 300], [2, 300], [4, 200]]);
  assert.deepEqual(finals[0]?.rk, rankSlots([100, 300, 300, 50, 200, 0]).rk);
  assert.deepEqual(finals[0]?.tot, [100, 300, 300, 50, 200, 0]);
});

test('final tick idles forever and restore with sentStart true resends nothing', async () => {
  const h = makeHarness(6);
  h.ctx.st.score = [10, 20, 30, 40, 50, 60];
  const p = finalDriver.enter(h.ctx, 'result');
  await h.clock.advance(2000);
  await p;
  assert.equal(await finalDriver.tick(h.ctx), 'idle');
  assert.equal(await finalDriver.tick(h.ctx), 'idle');
  const count = roomPayloads(h, 'final').length;
  await finalDriver.enter(h.ctx, 'result', { restore: true });
  assert.equal(roomPayloads(h, 'final').length, count);
});

test('final onAction and skip are safe no-ops', async () => {
  const h = makeHarness(6);
  finalDriver.onAction(h.ctx, ansRow(1, 0, 0, 0, 1_000_001));
  finalDriver.skip(h.ctx);
  assert.equal(await finalDriver.tick(h.ctx), 'idle');
});
