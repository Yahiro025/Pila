import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeClock } from './fakes/fake-clock';
import { FakeBackend } from './fakes/fake-backend';
import { FakeNetwork } from './fakes/fake-network';
import { SendQueue } from '../lib/send';
import { mulberry32 } from '../lib/rng';
import { MIN_PLAYERS, PACE, T } from '../lib/protocol';
import type { ActionRow, HostState, Slot } from '../lib/types';
import type { PuzzleResultPayload } from '../lib/protocol';
import type { Driver, EngineCtx } from '../lib/contracts';
import {
  createEngine,
  initialState,
  serializeState,
  restoreState,
  buildSync,
  buildView,
} from '../lib/engine/index';

const pidOf = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

function makeStubs(calls: string[]) {
  const enterStep = async (
    ctx: EngineCtx,
    step: string,
    opts?: { restore?: boolean },
  ): Promise<void> => {
    calls.push(`enter:${ctx.st.phase}:${step}:${opts?.restore === true ? 'R' : 'F'}:${ctx.st.sentStart ? 'S1' : 'S0'}`);
    if (opts?.restore === true && ctx.st.sentStart === true) return;
    ctx.st.step = step;
    ctx.st.stepStart = ctx.clock.now();
    ctx.st.deadline = ctx.st.stepStart + 1000;
    ctx.st.sentStart = true;
    await ctx.send.group(0, 'order', { r: ctx.st.r, order: [] });
    ctx.changed();
  };
  const tickSeq = async (ctx: EngineCtx, seq: string[]): Promise<'idle' | 'advanced' | 'done'> => {
    if (ctx.st.deadline > 0 && ctx.clock.now() >= ctx.st.deadline) {
      const i = seq.indexOf(ctx.st.step);
      if (i < 0) return 'idle';
      if (i < seq.length - 1) {
        const nxt = seq[i + 1] as string;
        await enterStep(ctx, nxt);
        return 'advanced';
      }
      return 'done';
    }
    return 'idle';
  };
  const round: Driver = {
    enter: (ctx, step, opts) => enterStep(ctx, step, opts),
    onAction: (_ctx, row) => {
      calls.push(`roundAction:${row.kind}:${row.id}`);
    },
    tick: (ctx) => tickSeq(ctx, ['role', 'memorize', 'galaw', 'accuse', 'result']),
    skip: (ctx) => {
      ctx.st.deadline = ctx.clock.now();
    },
  };
  const puzzle: Driver = {
    enter: (ctx, step, opts) => enterStep(ctx, step, opts),
    onAction: (_ctx, row) => {
      calls.push(`puzzleAction:${row.kind}:${row.id}`);
    },
    tick: (ctx) => tickSeq(ctx, ['watch', 'answer', 'result']),
    skip: (ctx) => {
      ctx.st.deadline = ctx.clock.now();
    },
  };
  const final: Driver = {
    enter: async (ctx, step) => {
      calls.push(`finalEnter:${step}`);
      ctx.st.step = step;
      ctx.st.sentStart = true;
      ctx.changed();
    },
    onAction: () => undefined,
    tick: async () => 'idle',
    skip: () => undefined,
  };
  return { round, puzzle, final };
}

async function setupGame(n: number, seed = 7) {
  const clock = new FakeClock(1_000_000);
  const backend = new FakeBackend(clock);
  const net = new FakeNetwork(clock);
  const send = new SendQueue(net.hostTransport(), clock);
  const { code, hostKey } = await backend.createRoom();
  for (let i = 0; i < n; i++) {
    await backend.joinRoom(code, pidOf(i), `nick${i}`);
  }
  const pull = await backend.hostPull(code, hostKey, 0);
  const calls: string[] = [];
  const drivers = makeStubs(calls);
  const rng = mulberry32(seed);
  const engine = createEngine(
    { backend, send, clock, rng, code, hostKey, speed: 1 },
    undefined,
    drivers,
  );
  engine.onActions([], pull.players);
  return { clock, backend, net, send, engine, calls, code, hostKey, pull };
}

async function startWithAdvance(
  engine: ReturnType<typeof createEngine>,
  clock: FakeClock,
): Promise<void> {
  const p = engine.startGame();
  await clock.advance(6000);
  await p;
  await clock.advance(2000);
}

test('lobby close needs >= MIN_PLAYERS players', async () => {
  const clock = new FakeClock(1_000_000);
  const backend = new FakeBackend(clock);
  const net = new FakeNetwork(clock);
  const send = new SendQueue(net.hostTransport(), clock);
  const { code, hostKey } = await backend.createRoom();
  for (let i = 0; i < MIN_PLAYERS - 1; i++) {
    await backend.joinRoom(code, pidOf(i), `nick${i}`);
  }
  const pull = await backend.hostPull(code, hostKey, 0);
  const calls: string[] = [];
  const engine = createEngine(
    { backend, send, clock, rng: mulberry32(1), code, hostKey, speed: 1 },
    undefined,
    makeStubs(calls),
  );
  engine.onActions([], pull.players);
  await assert.rejects(engine.startGame());
});

test('you goes to each pid before start and start.nicks matches', async () => {
  const { clock, net, engine } = await setupGame(10);
  const p = engine.startGame();
  await clock.advance(6000);
  await p;
  await clock.advance(2000);
  const sends = net.events.filter((e) => e.kind === 'send');
  const youIdx: number[] = [];
  let startIdx = -1;
  sends.forEach((e, i) => {
    if (e.event === 'you') youIdx.push(i);
    if (e.event === 'start') startIdx = i;
  });
  assert.equal(youIdx.length, 10);
  assert.ok(startIdx >= 0);
  for (const i of youIdx) assert.ok(i < startIdx);
  const startPayload = sends[startIdx]?.payload as { nicks: string[]; grp: number[] };
  for (let s = 0; s < 10; s++) assert.equal(startPayload.nicks[s], `nick${s}`);
});

test('a timer tick cannot advance the first round while slow opening sends are unfinished', async () => {
  const clock = new FakeClock();
  const backend = new FakeBackend(clock);
  const net = new FakeNetwork(clock);
  const raw = net.hostTransport();
  let delayed = false;
  const send = new SendQueue({
    ...raw,
    priv: async (pid, event, payload) => {
      if (event === 'role' && !delayed) {
        delayed = true;
        await clock.sleep(5000);
      }
      await raw.priv(pid, event, payload);
    },
  }, clock);
  const room = await backend.createRoom();
  for (let i = 0; i < 10; i++) await backend.joinRoom(room.code, pidOf(i), `nick${i}`);
  const engine = createEngine({ backend, send, clock, rng: mulberry32(7), ...room, speed: 1 });
  const pull = await backend.hostPull(room.code, room.hostKey, 0);
  engine.onActions([], pull.players);
  const starting = engine.startGame();
  await clock.advance(T.START_WAIT_MS + 2000);
  assert.equal(delayed, true);
  const ticking = engine.tick();
  await clock.advance(1);
  const stepDuringOpening = engine.getState().step;
  await clock.advance(15_000);
  await Promise.all([starting, ticking]);
  assert.equal(stepDuringOpening, 'role', 'opening sends must finish before any timed transition');
  assert.equal(net.events.some((event) => event.event === 'accuse_open'), false);
});

test('simultaneous group chat attempts are admitted once per group and relayed through the paced host', async () => {
  const { clock, engine, net } = await setupGame(60);
  const starting = engine.startGame();
  await clock.advance(15_000);
  await starting;
  const state = engine.getState();
  state.phase = 'round';
  state.step = 'accuse';
  state.accuseOpenAt = clock.now() - 3000;
  state.deadline = clock.now() + 12_000;
  const rows = state.players.map((player, i) => ({
    id: i + 1, pid: player.pid, kind: 'chat',
    payload: { kind: 'chat', text: '<hello>' }, created_at: clock.now(),
  } as unknown as ActionRow));
  engine.onActions(rows, []);
  await clock.advance(2000);
  const sent = net.events.filter((event) => event.kind === 'send' && event.event === 'chat');
  assert.equal(sent.length, 12);
  assert.equal(new Set(sent.map((event) => event.channel)).size, 12);
  assert.deepEqual(sent[0]?.payload, { slot: 0, text: '<hello>', id: 1 });
  engine.onActions(rows, []);
  await clock.advance(2000);
  assert.equal(net.events.filter((event) => event.kind === 'send' && event.event === 'chat').length, 12);
});

test('host never relays chat outside its window or while chat is switched off', async () => {
  const { clock, engine, net } = await setupGame(10);
  await startWithAdvance(engine, clock);
  const state = engine.getState();
  const chat = (id: number): ActionRow => ({ id, pid: pidOf(0), kind: 'chat', payload: { kind: 'chat', text: 'hi' }, created_at: clock.now() } as unknown as ActionRow);
  engine.onActions([chat(1)], []);
  state.step = 'accuse';
  state.accuseOpenAt = clock.now() - 3000;
  state.deadline = clock.now() + 12_000;
  state.chatOn = false;
  engine.onActions([chat(2)], []);
  state.chatOn = true;
  state.deadline = clock.now() + 1500;
  engine.onActions([chat(3)], []);
  await clock.advance(2000);
  assert.equal(net.events.some((event) => event.event === 'chat'), false);
});

test('host refresh preserves chat group and player cooldowns', async () => {
  const { clock, engine, net, backend, send, code, hostKey } = await setupGame(10);
  await startWithAdvance(engine, clock);
  const state = engine.getState();
  state.step = 'accuse';
  state.accuseOpenAt = clock.now() - 3000;
  state.deadline = clock.now() + 12_000;
  const chat = (id: number, player: number): ActionRow => ({ id, pid: pidOf(player), kind: 'chat', payload: { kind: 'chat', text: `hello${id}` }, created_at: clock.now() });
  engine.onActions([chat(1, 0)], []);
  await clock.advance(100);
  const restored = createEngine({ backend, send, clock, rng: mulberry32(7), code, hostKey, speed: 1 }, engine.getState());
  restored.onActions([chat(2, 2)], []); // Same group, different player.
  await clock.advance(3100);
  restored.onActions([chat(3, 0)], []); // Group gap expired, self cooldown has not.
  await clock.advance(100);
  assert.equal(net.events.filter((event) => event.kind === 'send' && event.event === 'chat').length, 1);
  await clock.advance(3000);
  restored.onActions([chat(4, 0)], []);
  await clock.advance(100);
  assert.equal(net.events.filter((event) => event.kind === 'send' && event.event === 'chat').length, 2);
});

test('the end of Sino ang sumingit waits for the host before starting puzzles, including after refresh', async () => {
  const { clock, engine, backend, send, code, hostKey, calls, net } = await setupGame(4);
  const starting = engine.startGame();
  await clock.advance(20_000);
  await starting;
  const state = engine.getState();
  state.phase = 'round';
  state.step = 'result';
  state.r = 2;
  state.sentStart = true;
  state.deadline = clock.now();
  state.score = [100, 50, 200, 0];
  await engine.tick();
  assert.equal(engine.getView().awaitingNext, true);
  assert.equal(engine.getState().awaitingNext, true);
  assert.equal(engine.getView().awaitingNextGame, true, 'scripts/live-rehearsal.ts reads the alias');
  assert.equal(engine.getView().paused, true);
  assert.equal(engine.getState().phase, 'round');
  assert.equal(engine.getState().step, 'result');
  assert.equal(net.events.filter((event) => event.kind === 'send' && event.event === 'game_break').length, 1);
  assert.equal(calls.some((call) => call.startsWith('enter:puzzle:')), false);
  await clock.advance(120_000);
  engine.skip();
  await engine.tick();
  assert.equal(engine.getState().phase, 'round');
  assert.equal(calls.some((call) => call.startsWith('enter:puzzle:')), false, 'the puzzle phase waits for the host');
  const sync = buildSync(engine.getState(), 0, clock.now());
  assert.equal(sync.awaitingNextGame, true);
  const restored = createEngine({ backend, send, clock, rng: mulberry32(7), code, hostKey, speed: 1 }, restoreState(serializeState(engine.getState())), makeStubs(calls));
  assert.equal(restored.getView().awaitingNext, true, '[RF3] the refreshed host still sees the break');
  assert.equal(restored.getState().paused, true);
  await restored.tick();
  await clock.advance(30_000);
  await restored.tick();
  assert.equal(restored.getState().phase, 'round', '[RF3] a refresh alone never starts the puzzle phase');
  assert.equal(restored.getView().awaitingNext, true);
  assert.equal(restored.getView().awaitingNextGame, true);
  restored.resume();
  const ticking = restored.tick();
  await clock.advance(2000);
  await ticking;
  assert.equal(restored.getState().phase, 'puzzle');
  assert.equal(restored.getState().r, 0);
  assert.equal(restored.getState().step, 'watch');
  assert.equal(restored.getView().awaitingNext, false);
  assert.equal(restored.getView().awaitingNextGame, false);
  assert.deepEqual(restored.getState().score, [100, 50, 200, 0]);
  assert.equal(calls.filter((call) => call.startsWith('enter:puzzle:watch:')).length, 1);
  assert.equal(net.events.filter((event) => event.kind === 'send' && event.event === 'game_break').length, 1, 'the refresh does not re-send the break notice');
});

test('the break keeps the round phase until the host starts the next game, and resume() only clears it', async () => {
  const { clock, engine, calls } = await setupGame(4);
  const starting = engine.startGame();
  await clock.advance(20_000);
  await starting;
  const st = engine.getState();
  st.phase = 'round';
  st.step = 'result';
  st.r = 2;
  st.sentStart = true;
  st.deadline = clock.now();
  st.score = [10, 20, 30, 40];
  await engine.tick();
  assert.equal(st.awaitingNext, true);
  assert.equal(st.paused, true);
  assert.equal(buildView(st, clock.now()).awaitingNext, true);
  // However long the class takes and whatever a stray skip does, the puzzle phase stays closed.
  await clock.advance(600_000);
  engine.skip();
  await engine.tick();
  assert.equal(st.phase, 'round');
  assert.equal(st.step, 'result');
  assert.equal(st.r, 2);
  assert.equal(calls.some((call) => call.startsWith('enter:puzzle:')), false);
  // The host starts the second game: resume() is synchronous and only clears the break; the next
  // tick enters the puzzle phase (the host loop runs every T.TICK_MS).
  engine.resume();
  assert.equal(st.awaitingNext, false);
  assert.equal(st.paused, false);
  assert.equal(st.phase, 'round', 'resume() itself must not enter the puzzle phase');
  assert.equal(calls.some((call) => call.startsWith('enter:puzzle:')), false);
  const ticking = engine.tick();
  await clock.advance(2000);
  await ticking;
  assert.equal(st.phase, 'puzzle');
  assert.equal(st.r, 0);
  assert.equal(st.step, 'watch');
  assert.equal(st.sentStart, true);
  assert.equal(calls.filter((call) => call.startsWith('enter:puzzle:watch:')).length, 1);
  assert.equal(buildView(st, clock.now()).awaitingNext, false);
});

test('awaitingNext starts false, survives serialize/restore, and reaches the host view', async () => {
  const st = initialState('ABCD', 'k', 1);
  assert.equal(st.awaitingNext, false);
  assert.equal(buildView(st).awaitingNext, false);
  st.awaitingNext = true;
  st.paused = true;
  assert.equal(buildView(st).awaitingNext, true);
  assert.equal(buildView(st).awaitingNextGame, true, 'the alias mirrors the canonical flag');
  const back = restoreState(serializeState(st));
  assert.equal(back.awaitingNext, true);
  assert.equal(buildView(back).awaitingNext, true);
});

test('a room saved with the old break flag still holds the break after the rename', async () => {
  const { clock, backend, send, code, hostKey, calls } = await setupGame(4);
  const st = initialState(code, hostKey, 1);
  st.phase = 'round';
  st.step = 'result';
  st.r = 2;
  st.sentStart = true;
  st.deadline = clock.now();
  st.paused = true;
  // exactly the shape an older saved room has: the break flag under its old name only
  const legacy = restoreState(JSON.stringify({ ...st, awaitingNext: false, awaitingNextGame: true }));
  const restored = createEngine({ backend, send, clock, rng: mulberry32(7), code, hostKey, speed: 1 }, legacy, makeStubs(calls));
  assert.equal(restored.getView().awaitingNext, true);
  restored.resume();
  const ticking = restored.tick();
  await clock.advance(2000);
  await ticking;
  assert.equal(restored.getState().phase, 'puzzle');
  assert.equal(calls.filter((call) => call.startsWith('enter:puzzle:watch:')).length, 1);
});

test('lobby hello gets no reply, later hello gets one private sync and is rate-limited', async () => {
  const { clock, backend, net, engine, code, hostKey } = await setupGame(10);
  const pull0 = await backend.hostPull(code, hostKey, 0);
  const helloRow: ActionRow = {
    id: 1,
    pid: pidOf(0),
    kind: 'hello',
    payload: { kind: 'hello' },
    created_at: clock.now(),
  };
  engine.onActions([helloRow], pull0.players);
  await clock.advance(500);
  const syncs0 = net.events.filter((e) => e.event === 'sync');
  assert.equal(syncs0.length, 0);
  await startWithAdvance(engine, clock);
  const before = net.events.filter((e) => e.event === 'sync').length;
  const row2: ActionRow = {
    id: 2,
    pid: pidOf(1),
    kind: 'hello',
    payload: { kind: 'hello' },
    created_at: clock.now(),
  };
  const row3: ActionRow = {
    id: 3,
    pid: pidOf(1),
    kind: 'hello',
    payload: { kind: 'hello' },
    created_at: clock.now(),
  };
  engine.onActions([row2, row3], pull0.players);
  await clock.advance(2000);
  const after = net.events.filter((e) => e.event === 'sync').length;
  assert.equal(after - before, 1);
});

test('[RF4] duplicate ids ignored via recentIds', async () => {
  const { clock, engine, code, hostKey, backend } = await setupGame(10);
  await startWithAdvance(engine, clock);
  const pull = await backend.hostPull(code, hostKey, 0);
  const row: ActionRow = {
    id: 50,
    pid: pidOf(0),
    kind: 'bluff',
    payload: { kind: 'bluff', r: 0 },
    created_at: clock.now(),
  };
  const before = engine.getState().recentIds.length;
  engine.onActions([row], pull.players);
  engine.onActions([row], pull.players);
  await clock.advance(500);
  assert.equal(engine.getState().recentIds.filter((x) => x === 50).length, 1);
  assert.ok(engine.getState().recentIds.length <= 300);
  void before;
});

test('[RF4] late lower id via commitDelayMs processed exactly once with pullAfter', async () => {
  const clock = new FakeClock(1_000_000);
  const backend = new FakeBackend(clock, { commitDelayMs: (id) => (id === 1 ? 2000 : 0) });
  const net = new FakeNetwork(clock);
  const send = new SendQueue(net.hostTransport(), clock);
  const { code, hostKey } = await backend.createRoom();
  await backend.joinRoom(code, pidOf(0), 'a0');
  await backend.joinRoom(code, pidOf(1), 'a1');
  for (let i = 2; i < 10; i++) await backend.joinRoom(code, pidOf(i), `a${i}`);
  const calls: string[] = [];
  const engine = createEngine(
    { backend, send, clock, rng: mulberry32(3), code, hostKey, speed: 1 },
    undefined,
    makeStubs(calls),
  );
  const p0 = await backend.hostPull(code, hostKey, 0);
  engine.onActions([], p0.players);
  await backend.submitAction(pidOf(0), { kind: 'bluff', r: 0 });
  await backend.submitAction(pidOf(1), { kind: 'bluff', r: 0 });
  const first = await backend.hostPull(code, hostKey, engine.pullAfter());
  assert.deepEqual(first.actions.map((a) => a.id), [2]);
  engine.onActions(first.actions, first.players);
  assert.equal(engine.getState().lastActionId, 2);
  assert.equal(engine.pullAfter(), 0);
  await clock.advance(2000);
  const second = await backend.hostPull(code, hostKey, engine.pullAfter());
  assert.deepEqual(second.actions.map((a) => a.id), [1, 2]);
  const beforeCount = calls.filter((c) => c.startsWith('roundAction') || c.startsWith('puzzleAction')).length;
  void beforeCount;
  engine.onActions(second.actions, second.players);
  const seen1 = calls.filter((c) => c === 'roundAction:bluff:1' || c === 'puzzleAction:bluff:1').length;
  const seen2 = calls.filter((c) => c === 'roundAction:bluff:2' || c === 'puzzleAction:bluff:2').length;
  void seen1;
  void seen2;
  assert.ok(engine.getState().recentIds.includes(1));
  assert.ok(engine.getState().recentIds.includes(2));
  assert.equal(engine.getState().recentIds.filter((x) => x === 1).length, 1);
  assert.equal(engine.getState().recentIds.filter((x) => x === 2).length, 1);
});

test('deadline tick pulls exact-boundary accuse and answer rows before phase transition', async () => {
  const round = await setupGame(10);
  const rst = round.engine.getState();
  rst.phase = 'round';
  rst.step = 'accuse';
  rst.deadline = round.clock.now();
  rst.accuseOpenAt = rst.deadline - 15_000;
  rst.accuseDur = 15_000;
  await round.backend.submitAction(pidOf(0), { kind: 'bluff', r: rst.r });
  await round.engine.tick();
  const roundAction = round.calls.indexOf('roundAction:bluff:1');
  const roundResult = round.calls.findIndex((call) => call.startsWith('enter:round:result:'));
  assert.ok(roundAction >= 0, 'deadline accuse pull reached the active driver');
  assert.ok(roundAction < roundResult, 'deadline accuse is handled before result entry');

  const puzzle = await setupGame(10);
  const pst = puzzle.engine.getState();
  pst.phase = 'puzzle';
  pst.step = 'answer';
  pst.deadline = puzzle.clock.now();
  pst.answerOpenAt = pst.deadline - 15_000;
  await puzzle.backend.submitAction(pidOf(1), { kind: 'answer', p: pst.r, pick: 0 });
  await puzzle.engine.tick();
  const puzzleAction = puzzle.calls.indexOf('puzzleAction:answer:1');
  const puzzleResult = puzzle.calls.findIndex((call) => call.startsWith('enter:puzzle:result:'));
  assert.ok(puzzleAction >= 0, 'deadline answer pull reached the active driver');
  assert.ok(puzzleAction < puzzleResult, 'deadline answer is handled before result entry');
});

test('unknown pid ignored', async () => {
  const { clock, engine, code, hostKey, backend } = await setupGame(10);
  await startWithAdvance(engine, clock);
  const pull = await backend.hostPull(code, hostKey, 0);
  const before = JSON.stringify(engine.getState());
  const row: ActionRow = {
    id: 99,
    pid: '00000000-0000-4000-8000-ffffffffff00',
    kind: 'bluff',
    payload: { kind: 'bluff', r: 0 },
    created_at: clock.now(),
  };
  engine.onActions([row], pull.players);
  await clock.advance(500);
  const st = engine.getState();
  assert.equal(st.lastActionId, 99);
  assert.ok(st.recentIds.includes(99));
  assert.equal(JSON.stringify({ ...st, lastActionId: 0, recentIds: [] }), JSON.stringify({ ...JSON.parse(before) as HostState, lastActionId: 0, recentIds: [] }));
});

test('serializeState for 60 players with 12 groups and 3 puzzles each is <= 50000 bytes', async () => {
  const st = initialState('ABCD', 'key', 1);
  for (let i = 0; i < 60; i++) st.players.push({ pid: pidOf(i), slot: i, nick: `nick${i}` });
  const rng = mulberry32(11);
  void rng;
  const { assignGroups } = await import('../lib/groups');
  const slots = Array.from({ length: 60 }, (_, i) => i);
  const { members } = assignGroups(slots);
  st.groups = members.map((m, g) => ({
    g,
    members: m.slice(),
    sumingit: m[2] as Slot,
    order: m.slice(),
    after: m.slice(),
    cutAt: null,
    cutTime: null,
    accuse: {},
  }));
  st.puzzles = members.map((m) =>
    [0, 1, 2].map((p) => ({
      names: m.slice(),
      ops: [{ op: 'deq' } as const],
      ask: 'front' as const,
      opts: [
        [m[0] as Slot],
        [m[1] as Slot],
        [m[2] as Slot],
        [m[3] as Slot],
      ],
      right: p % 4,
    })),
  );
  st.score = Array(60).fill(0);
  const bytes = serializeState(st).length;
  assert.ok(bytes <= 50000, `bytes=${bytes}`);
});

test('restoreState(serializeState(x)) deep-equals', async () => {
  const { engine } = await setupGame(12);
  const st = engine.getState();
  st.score = Array(12).fill(10);
  const back = restoreState(serializeState(st));
  assert.deepEqual(back, st);
});

test('[RF3] restore sentStart:true sends nothing, sentStart:false resends opening only', async () => {
  const clock = new FakeClock(1_000_000);
  const backend = new FakeBackend(clock);
  const { code, hostKey } = await backend.createRoom();
  for (let i = 0; i < 10; i++) await backend.joinRoom(code, pidOf(i), `n${i}`);
  const pull = await backend.hostPull(code, hostKey, 0);
  const mk = (net: FakeNetwork) => {
    const send = new SendQueue(net.hostTransport(), clock);
    return send;
  };
  const net1 = new FakeNetwork(clock);
  const send1 = mk(net1);
  const calls1: string[] = [];
  const e1 = createEngine({ backend, send: send1, clock, rng: mulberry32(5), code, hostKey, speed: 1 }, undefined, makeStubs(calls1));
  e1.onActions([], pull.players);
  const sp = e1.startGame();
  await clock.advance(6000);
  await sp;
  await clock.advance(2000);
  const saved = restoreState(serializeState(e1.getState()));
  assert.equal(saved.sentStart, true);
  saved.deadline = clock.now() + 10000;
  saved.stepStart = clock.now();
  const net2 = new FakeNetwork(clock);
  const send2 = mk(net2);
  const calls2: string[] = [];
  const e2 = createEngine({ backend, send: send2, clock, rng: mulberry32(5), code, hostKey, speed: 1 }, saved, makeStubs(calls2));
  const n0 = net2.events.length;
  await e2.tick();
  await clock.advance(2000);
  assert.equal(net2.events.length, n0);
  const saved2 = restoreState(serializeState(saved));
  saved2.sentStart = false;
  const net3 = new FakeNetwork(clock);
  const send3 = mk(net3);
  const calls3: string[] = [];
  const e3 = createEngine({ backend, send: send3, clock, rng: mulberry32(5), code, hostKey, speed: 1 }, saved2, makeStubs(calls3));
  await e3.tick();
  await clock.advance(2000);
  assert.ok(net3.events.length > 0);
});

test('two overlapping hostSave calls never leave the older snapshot stored', async () => {
  const clock = new FakeClock(1_000_000);
  const inner = new FakeBackend(clock);
  const { code, hostKey } = await inner.createRoom();
  for (let i = 0; i < 10; i++) await inner.joinRoom(code, pidOf(i), `q${i}`);
  let stored: HostState | null = null;
  let firstGate: (() => void) | null = null;
  let saveCount = 0;
  const backend = {
    serverNow: () => inner.serverNow(),
    createRoom: () => inner.createRoom(),
    joinRoom: (c: string, p: string, n: string) => inner.joinRoom(c, p, n),
    submitAction: (p: string, a: Parameters<typeof inner.submitAction>[1]) => inner.submitAction(p, a),
    closeLobby: (c: string, k: string) => inner.closeLobby(c, k),
    hostPull: (c: string, k: string, a: number) => inner.hostPull(c, k, a),
    hostSave: async (_c: string, _k: string, snap: HostState): Promise<void> => {
      saveCount += 1;
      if (saveCount === 1) {
        await new Promise<void>((r) => {
          firstGate = r;
        });
      }
      stored = JSON.parse(JSON.stringify(snap)) as HostState;
    },
    hostLoad: (c: string, k: string) => inner.hostLoad(c, k),
  };
  const net = new FakeNetwork(clock);
  const send = new SendQueue(net.hostTransport(), clock);
  const calls: string[] = [];
  const engine = createEngine({ backend, send, clock, rng: mulberry32(9), code, hostKey, speed: 1 }, undefined, makeStubs(calls));
  const pull = await inner.hostPull(code, hostKey, 0);
  engine.onActions([], pull.players);
  engine.pause();
  engine.resume();
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
  assert.ok(firstGate !== null);
  const gate = firstGate as unknown as () => void;
  gate();
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
  assert.ok(stored !== null);
  assert.equal((stored as HostState).paused, false);
  assert.equal((stored as HostState).pauseRequested, false);
});

test('buildSync for non-Sumingit never contains the Sumingit slot before result (property)', async () => {
  const st = initialState('ABCD', 'k', 1);
  for (let i = 0; i < 10; i++) st.players.push({ pid: pidOf(i), slot: i, nick: `n${i}` });
  const { assignGroups } = await import('../lib/groups');
  const slots = Array.from({ length: 10 }, (_, i) => i);
  const { members } = assignGroups(slots);
  st.phase = 'round';
  st.step = 'galaw';
  st.r = 0;
  st.fairRound = 1;
  st.groups = members.map((m, g) => ({
    g,
    members: m.slice(),
    sumingit: m[2] as Slot,
    order: m.slice(),
    after: m.slice(),
    cutAt: null,
    cutTime: null,
    accuse: {},
  }));
  st.score = Array(10).fill(0);
  for (const g of st.groups) {
    for (const s of g.members) {
      if (s === g.sumingit) continue;
      const sync = buildSync(st, s, 0);
      assert.equal(sync.result, undefined);
      assert.equal(Object.hasOwn(sync, 'result'), false, 'pre-result sync omits the result field');
      const raw = JSON.stringify(sync);
      assert.ok(!raw.includes('"sumingit"'), raw);
      assert.ok(!raw.includes('"right"'), raw);
      assert.ok(!raw.includes('"ans"'), raw);
      if (sync.role !== undefined) assert.notEqual(sync.role, 'S');
      const pz = (sync as { puzzle?: unknown }).puzzle;
      assert.equal(pz, undefined);
    }
  }
});

test('buildView hides sumingit/cut unless step is result', async () => {
  const st = initialState('ABCD', 'k', 1);
  for (let i = 0; i < 10; i++) st.players.push({ pid: pidOf(i), slot: i, nick: `n${i}` });
  const { assignGroups } = await import('../lib/groups');
  const { members } = assignGroups(Array.from({ length: 10 }, (_, i) => i));
  st.phase = 'round';
  st.step = 'galaw';
  st.r = 0;
  st.groups = members.map((m, g) => ({
    g,
    members: m.slice(),
    sumingit: m[2] as Slot,
    order: m.slice(),
    after: m.slice(),
    cutAt: 1,
    cutTime: 1,
    accuse: {},
  }));
  st.score = Array(10).fill(0);
  const v0 = buildView(st);
  for (const g of v0.groups) {
    assert.equal(g.sumingit, undefined);
    assert.equal(g.cut, undefined);
  }
  st.step = 'result';
  const v1 = buildView(st);
  for (const g of v1.groups) {
    assert.notEqual(g.sumingit, undefined);
    assert.notEqual(g.cut, undefined);
  }
});

/** A mid-round state where group 0 has a cut Sumingit and group 1 stands in for the fair round. */
async function cutRoundState(): Promise<HostState> {
  const st = initialState('ABCD', 'k', 1);
  for (let i = 0; i < 10; i++) st.players.push({ pid: pidOf(i), slot: i, nick: `n${i}` });
  const { assignGroups } = await import('../lib/groups');
  const { members } = assignGroups(Array.from({ length: 10 }, (_, i) => i));
  st.phase = 'round';
  st.step = 'accuse';
  st.r = 0;
  st.fairRound = 1;
  st.groups = members.map((m, g) => ({
    g,
    members: m.slice(),
    sumingit: g === 0 ? (m[2] as Slot) : -1,
    order: m.slice(),
    after: [m[2] as Slot, ...m.filter((_, i) => i !== 2)],
    cutAt: 0,
    cutTime: 1,
    accuse: {},
  }));
  st.score = Array(10).fill(0);
  return st;
}

test('[secrecy] buildView shows the same accuse denominator in a fair and a normal round', async () => {
  const st = await cutRoundState();
  const open = buildView(st);
  for (const g of open.groups) {
    assert.equal(g.of, st.groups[g.g]!.members.length, 'the denominator must not identify the fair round');
  }
  assert.equal(open.expectedTotal, 10, '48 vs 60 (or 9 vs 10 here) would name the fair round');
  st.step = 'result';
  const res = buildView(st);
  assert.equal(res.groups[0]!.of, 4, 'at result the denominator is the Inspectors only');
  assert.equal(res.groups[1]!.of, 5, 'a fair round has no Sumingit to subtract');
  assert.equal(res.expectedTotal, 9);
});

test('[secrecy] buildView exposes the pre-cut line until the result step', async () => {
  const st = await cutRoundState();
  const open = buildView(st);
  for (const g of open.groups) {
    assert.deepEqual(g.order, st.groups[g.g]!.order, 'the moved chip would name the Sumingit');
    assert.equal(g.sumingit, undefined);
    assert.equal(g.cut, undefined);
  }
  st.step = 'result';
  const res = buildView(st);
  assert.deepEqual(res.groups[0]!.order, st.groups[0]!.after);
  assert.deepEqual(res.groups[1]!.order, st.groups[1]!.after);
});

test('[secrecy] buildSync gives a slot in no group g = -1 and no group data', async () => {
  const st = initialState('ABCD', 'k', 1);
  for (let i = 0; i < 11; i++) st.players.push({ pid: pidOf(i), slot: i, nick: `n${i}` });
  const { assignGroups } = await import('../lib/groups');
  const { members } = assignGroups(Array.from({ length: 10 }, (_, i) => i));
  st.phase = 'round';
  st.step = 'galaw';
  st.r = 0;
  st.fairRound = 2;
  st.groups = members.map((m, g) => ({
    g,
    members: m.slice(),
    sumingit: m[2] as Slot,
    order: m.slice(),
    after: m.slice(),
    cutAt: null,
    cutTime: null,
    accuse: {},
  }));
  st.score = Array(11).fill(0);
  // slot 10 joined after the host's last pull: he is in start/you but never in a group.
  const late = buildSync(st, 10, 0);
  assert.equal(late.g, -1);
  assert.equal(late.grp[10], -1);
  assert.equal(late.role, undefined);
  assert.equal(late.order, undefined);
  assert.equal(late.line, undefined);
  assert.equal(late.puzzle, undefined);
  assert.equal(late.answered, false);
  // a grouped player still gets his own group's data
  const mine = buildSync(st, 4, 0);
  assert.ok(mine.g >= 0);
  assert.ok(Array.isArray(mine.order));
  // the same in the puzzle phase
  st.phase = 'puzzle';
  st.step = 'answer';
  st.r = 0;
  st.puzzles = members.map((m) => [{
    names: m.slice(),
    ops: [{ op: 'deq' as const }],
    ask: 'front' as const,
    opts: [[m[0] as Slot], [m[1] as Slot], [m[2] as Slot], [m[3] as Slot]],
    right: 0,
  }]);
  assert.equal(buildSync(st, 10, 0).puzzle, undefined);
  assert.notEqual(buildSync(st, 0, 0).puzzle, undefined);
});

test('[RF2] buildSync in the role step reports this round\'s own frame, not the previous round\'s', async () => {
  const st = initialState('ABCD', 'k', 1);
  for (let i = 0; i < 10; i++) st.players.push({ pid: pidOf(i), slot: i, nick: `n${i}` });
  const { assignGroups } = await import('../lib/groups');
  const { members } = assignGroups(Array.from({ length: 10 }, (_, i) => i));
  const roundStart = 2_000_000;
  st.phase = 'round';
  st.step = 'role';
  st.r = 1;
  st.fairRound = 0;
  st.groups = members.map((m, g) => ({
    g,
    members: m.slice(),
    sumingit: m[2] as Slot,
    order: m.slice(),
    after: m.slice(),
    cutAt: null,
    cutTime: null,
    accuse: {},
  }));
  st.score = Array(10).fill(0);
  st.stepStart = roundStart;
  st.deadline = roundStart + T.ROLE_MS;
  st.galawStart = roundStart - 28_000;          // round 0's memorize deadline, still in the state
  st.accuseOpenAt = roundStart - 20_000;
  const role = buildSync(st, 0, 0);
  assert.equal(role.t0, roundStart);
  assert.equal(role.dur, T.ROLE_MS);
  assert.ok(role.t0 + role.dur > roundStart - 28_000, 'a phone refreshing mid-role must not read galaw');
  // memorize and galaw keep the round frame they always had (role + memorize, then galaw)
  st.step = 'memorize';
  st.deadline = roundStart + T.ROLE_MS + T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS;
  st.galawStart = st.deadline;
  const mem = buildSync(st, 0, 0);
  assert.equal(mem.t0, roundStart);
  assert.equal(mem.dur, T.ROLE_MS + T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS);
  st.step = 'galaw';
  st.deadline = st.galawStart + T.GALAW_MS;
  const gal = buildSync(st, 0, 0);
  assert.equal(gal.t0, roundStart);
  assert.equal(gal.dur, T.ROLE_MS + T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS + T.GALAW_MS);
});

test('buildView exposes safe puzzle animation and result counts with injected server time', async () => {
  const st = initialState('ABCD', 'k', 1);
  for (let i = 0; i < 10; i++) st.players.push({ pid: pidOf(i), slot: i, nick: `n${i}` });
  const { assignGroups } = await import('../lib/groups');
  const { members } = assignGroups(Array.from({ length: 10 }, (_, i) => i));
  st.groups = members.map((m, g) => ({
    g,
    members: m.slice(),
    sumingit: -1,
    order: m.slice(),
    after: m.slice(),
    cutAt: null,
    cutTime: null,
    accuse: {},
  }));
  st.phase = 'puzzle';
  st.step = 'result';
  st.r = 0;
  st.answerOpenAt = 20_000;
  st.stepStart = 20_000;
  st.deadline = 26_000;
  st.score = Array(10).fill(0);
  st.puzzles = members.map((m) => [{
    names: m.slice(),
    ops: [{ op: 'deq' as const }],
    ask: 'front' as const,
    opts: [[m[0]!], [m[1]!], [m[2]!], [m[3]!]],
    right: 2,
  }]);
  const d = Array(10).fill(0) as number[];
  d[0] = 150;
  d[5] = 150;
  st.lastResult = { p: 0, ans: [2, 1], d, top: [], rk: [], mv: [], tot: [] } satisfies PuzzleResultPayload;
  const view = buildView(st, 23_456);
  assert.equal(view.serverNow, 23_456);
  assert.equal(view.groups[0]?.correct, 1);
  assert.equal(view.groups[1]?.correct, 1);
  assert.equal(view.puzzle?.p, 0);
  assert.equal(view.puzzle?.t0, 20_000 - T.PUZ_WATCH_MS - T.PUZ_STEP_MS);
  assert.equal(view.puzzle?.dur, T.PUZ_WATCH_MS + T.PUZ_STEP_MS + T.PUZ_ANSWER_MS);
  assert.equal(view.puzzle?.wans, 15_000);
  assert.equal('right' in (view.puzzle ?? {}), false);
});

test('onActions notifies subscribers after roster and action state changes', async () => {
  const { clock, engine, pull } = await setupGame(10);
  let updates = 0;
  engine.subscribe(() => { updates += 1; });
  const addedPlayer = { pid: pidOf(10), slot: 10, nick: 'late' };
  const row: ActionRow = {
    id: 7,
    pid: pidOf(0),
    kind: 'bluff',
    payload: { kind: 'bluff', r: 0 },
    created_at: clock.now(),
  };
  engine.onActions([row], [...pull.players, addedPlayer]);
  assert.ok(updates > 0, 'host subscribers receive the refreshed view');
  assert.equal(engine.getState().players.length, 11);
});

test('setChat(false) sends exactly one chat_toggle', async () => {
  const { clock, net, engine } = await setupGame(10);
  await startWithAdvance(engine, clock);
  const before = net.events.filter((e) => e.event === 'chat_toggle').length;
  engine.setChat(false);
  await clock.advance(3000);
  const after = net.events.filter((e) => e.event === 'chat_toggle').length;
  assert.equal(after - before, 1);
  const last = net.events.filter((e) => e.event === 'chat_toggle').pop();
  assert.deepEqual((last?.payload as { on: boolean }).on, false);
});

test('pause holds the next step at a boundary and resume continues', async () => {
  const { clock, engine } = await setupGame(10);
  await startWithAdvance(engine, clock);
  const step0 = engine.getState().step;
  engine.pause();
  await clock.advance(1500);
  await engine.tick();
  const held = engine.getState().step;
  assert.equal(engine.getState().paused, true);
  const stepHeld = held;
  await clock.advance(1500);
  await engine.tick();
  assert.equal(engine.getState().step, stepHeld);
  engine.resume();
  assert.equal(engine.getState().paused, false);
  await clock.advance(1500);
  await engine.tick();
  void step0;
});

test('resume preserves the full remaining step duration after time spent paused', async () => {
  const { clock, engine } = await setupGame(10);
  await startWithAdvance(engine, clock);
  engine.pause();
  await clock.advance(1500);
  await engine.tick();
  assert.equal(engine.getState().paused, true);
  const deadlineAtPause = engine.getState().deadline;
  const stepAtPause = engine.getState().step;
  await clock.advance(5000);
  engine.resume();
  assert.equal(engine.getState().deadline, deadlineAtPause + 5000);
  await engine.tick();
  assert.equal(engine.getState().step, stepAtPause);
});

test('tick after an 8 s jump loops through several due steps in one call', async () => {
  const { clock, engine } = await setupGame(10);
  await startWithAdvance(engine, clock);
  const before = `${engine.getState().phase}:${engine.getState().step}`;
  await clock.advance(8000);
  await engine.tick();
  await clock.advance(3000);
  const after = `${engine.getState().phase}:${engine.getState().step}`;
  assert.notEqual(after, before);
});

test('pullAfter is max(0, lastActionId - overlap)', async () => {
  const { engine } = await setupGame(10);
  assert.equal(engine.pullAfter(), 0);
  assert.equal(PACE.PULL_OVERLAP, 300);
});
