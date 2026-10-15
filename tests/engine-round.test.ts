import test from 'node:test';
import assert from 'node:assert/strict';
import { roundDriver } from '../lib/engine/round';
import { assignGroups } from '../lib/groups';
import { scoreRound } from '../lib/score';
import { T } from '../lib/protocol';
import type { EventMap, ResultPayload } from '../lib/protocol';
import { FakeClock } from './fakes/fake-clock';
import { FakeNetwork } from './fakes/fake-network';
import { SendQueue } from '../lib/send';
import { mulberry32 } from '../lib/rng';
import type { EngineCtx, HostSender, Payload } from '../lib/contracts';
import type { Action, ActionRow, HostState, Slot } from '../lib/types';

interface Harness {
  clock: FakeClock;
  net: FakeNetwork;
  send: SendQueue;
  st: HostState;
  ctx: EngineCtx;
  counters: { persist: number; changed: number };
  persistedResults: Array<ResultPayload | null>;
  nextId: number;
}

function makeHarness(o: { n: number; fairRound?: number; speed?: number; seed?: number }): Harness {
  const n = o.n;
  const speed = o.speed ?? 1;
  const clock = new FakeClock(1_000_000, speed);
  const net = new FakeNetwork(clock);
  const send = new SendQueue(net.hostTransport(), clock);
  const slots = Array.from({ length: n }, (_, i) => i);
  const ag = assignGroups(slots);
  send.setAudience({ players: n, groupSizes: ag.members.map((m) => m.length) });
  const rng = mulberry32(o.seed ?? 1);
  const st: HostState = {
    code: 'ABCD',
    hostKey: 'k',
    phase: 'round',
    step: 'role',
    r: 0,
    fairRound: o.fairRound ?? 1,
    used: [],
    players: slots.map((s) => ({ pid: `pid-${s}`, slot: s, nick: `n${s}` })),
    groups: ag.members.map((m, g) => ({
      g,
      members: [...m],
      sumingit: -1,
      order: [...m],
      after: [...m],
      cutAt: null,
      cutTime: null,
      accuse: {},
    })),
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
  const counters = { persist: 0, changed: 0 };
  const persistedResults: Array<ResultPayload | null> = [];
  const ctx: EngineCtx = {
    st,
    clock,
    send,
    rng,
    speed,
    changed() { counters.changed += 1; },
    async persist() {
      counters.persist += 1;
      const last = st.lastResult;
      persistedResults.push(last !== null && 'r' in last ? JSON.parse(JSON.stringify(last)) as ResultPayload : null);
    },
    slotOf(pid: string): Slot | undefined {
      const p = st.players.find((x) => x.pid === pid);
      return p === undefined ? undefined : p.slot;
    },
    pidOf(slot: Slot): string | undefined {
      const p = st.players.find((x) => x.slot === slot);
      return p === undefined ? undefined : p.pid;
    },
    async critical<T>(fn: () => Promise<T>, fallback: () => T): Promise<T> {
      try { return await fn(); } catch { return fallback(); }
    },
  };
  return { clock, net, send, st, ctx, counters, persistedResults, nextId: 1 };
}

async function settle<T>(p: Promise<T>, clock: FakeClock): Promise<T> {
  let done = false;
  let val: T | undefined;
  let err: unknown = null;
  let hasErr = false;
  void p.then(
    (v) => { done = true; val = v; },
    (e) => { done = true; err = e; hasErr = true; },
  );
  for (let i = 0; i < 3000 && !done; i++) {
    await clock.advance(25);
  }
  if (!done) throw new Error('settle timeout');
  if (hasErr) throw err;
  return val as T;
}

async function enterRole(h: Harness, opts?: { restore?: boolean }): Promise<void> {
  await settle(roundDriver.enter(h.ctx, 'role', opts), h.clock);
}

function mkRow(h: Harness, pid: string, payload: Action, createdAt: number): ActionRow {
  const id = h.nextId++;
  return { id, pid, kind: payload.kind, payload, created_at: createdAt };
}

function groupOf(h: Harness, slot: Slot): number {
  for (let g = 0; g < h.st.groups.length; g++) {
    if (h.st.groups[g]!.members.includes(slot)) return g;
  }
  return -1;
}

function sumingitOf(h: Harness, g: number): Slot | -1 {
  return h.st.groups[g]!.sumingit;
}

function privRoles(h: Harness): Array<{ pid: string; role: string; at: number }> {
  return h.net.events
    .filter((e) => e.event === 'role')
    .map((e) => ({ pid: (e.channel as string).slice(2), role: (e.payload as { role: string }).role, at: e.at }));
}

function roomPayloads(h: Harness, ev: string): Array<{ at: number; payload: unknown }> {
  return h.net.events.filter((e) => e.event === ev).map((e) => ({ at: e.at, payload: e.payload }));
}

async function fullRoundToResult(h: Harness, accuseFn?: (h: Harness) => void): Promise<void> {
  // assumes current step is 'role' for h.st.r, performs full cycle to end of result (deadline set, not yet ticked past)
  await enterRole(h);
  // role -> memorize
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'memorize');
  // memorize -> galaw
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'galaw');
  // galaw -> accuse (no cuts: wait full window)
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'accuse');
  await settle(h.send.idle(), h.clock);
  if (accuseFn !== undefined) accuseFn(h);
  // accuse -> result
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'result');
  await settle(h.send.idle(), h.clock);
}

test('3 rounds complete; one fair round at fairRound; no repeats; first mv zeros; scores match scoreRound', async () => {
  const h = makeHarness({ n: 10, fairRound: 1, seed: 7 });
  const seenS: Array<number[]> = [];
  for (let r = 0; r < 3; r++) {
    assert.equal(h.st.r, r);
    await fullRoundToResult(h);
    const res = h.st.lastResult as unknown as ResultPayload;
    assert.equal(res.r, r);
    seenS.push([...res.s]);
    // scores equal scoreRound per group
    for (const g of h.st.groups) {
      const d = scoreRound(g);
      for (const m of g.members) {
        assert.equal(res.d[m], d[m], `r=${r} slot=${m}`);
      }
    }
    if (r === 0) {
      assert.ok(res.mv.every((x) => x === 0), 'first mv all zeros');
    }
    if (r < 2) {
      await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
      const tr = await settle(roundDriver.tick(h.ctx), h.clock);
      assert.equal(tr, 'advanced');
      assert.equal(h.st.step, 'role');
      assert.equal(h.st.r, r + 1);
    } else {
      await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
      assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'done');
    }
  }
  // exactly one fair round at fairRound
  for (let r = 0; r < 3; r++) {
    const s = seenS[r]!;
    if (r === 1) assert.ok(s.every((x) => x === -1), 'fair round all -1');
    else assert.ok(s.every((x) => x !== -1), `round ${r} has sumingits`);
  }
  // no repeats per group across non-fair rounds
  const gCount = h.st.groups.length;
  for (let g = 0; g < gCount; g++) {
    assert.notEqual(seenS[0]![g], seenS[2]![g], `group ${g} no repeat`);
  }
});

test('S roles sent once per non-fair group before round_start; t0 and wr correct', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 11 });
  // fairRound 5 means no fair round in 0..2 (all non-fair)
  await enterRole(h);
  const roles = privRoles(h);
  assert.equal(roles.length, 10);
  // one S per group
  const sCount = h.st.groups.map((g) => g.sumingit);
  for (let g = 0; g < h.st.groups.length; g++) {
    const s = sCount[g]!;
    assert.notEqual(s, -1);
    const entry = roles.find((x) => x.pid === `pid-${s}`);
    assert.ok(entry !== undefined);
    assert.equal(entry.role, 'S');
  }
  const iRoles = roles.filter((x) => x.role === 'I');
  assert.equal(iRoles.length, 10 - h.st.groups.length);
  // privates before round_start
  const idxRoom = h.net.events.findIndex((e) => e.event === 'round_start');
  assert.ok(idxRoom >= 0);
  const lastPriv = h.net.events.map((e, i) => ({ e, i })).filter((x) => x.e.event === 'role').pop();
  assert.ok(lastPriv !== undefined && lastPriv.i < idxRoom);
  // t0 equals send time, wr correct
  const rs = roomPayloads(h, 'round_start')[0]!;
  const payload = rs.payload as { r: number; t0: number; wr: number; wa: number; wm: number; wc: number };
  assert.equal(payload.t0, rs.at);
  assert.equal(payload.wr, T.ROLE_MS);
  assert.equal(payload.wa, h.clock.scale(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS));
  assert.equal(payload.wm, h.clock.scale(T.GALAW_MS));
  assert.equal(payload.wc, h.clock.scale(T.ACCUSE_MS));
  assert.equal(h.st.stepStart, rs.at);
  assert.equal(h.st.deadline, rs.at + T.ROLE_MS);
});

test('D14: single cut keeps full 8s; all cut ends 1.5s after last; bluff keeps 8s; fair always 8s', async () => {
  // 60 players, 12 groups, fairRound far away
  const h = makeHarness({ n: 60, fairRound: 5, seed: 21 });
  await enterRole(h);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced'); // memorize
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced'); // galaw
  const galawStart = h.st.galawStart;
  assert.equal(h.st.deadline, galawStart + h.clock.scale(T.GALAW_MS));
  // only one sumingit cuts at +1s
  const g0 = 0;
  const s0 = sumingitOf(h, g0) as number;
  const order0 = [...h.st.groups[g0]!.order];
  const idx0 = order0.indexOf(s0);
  assert.ok(idx0 >= 2);
  await h.clock.advance(1000);
  const cutAt0 = h.clock.now();
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 0, at: 0 }, cutAt0));
  await settle(h.send.idle(), h.clock);
  // at galawStart+7999 still galaw (idle)
  await h.clock.advance(Math.max(0, galawStart + 7999 - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'idle');
  assert.equal(h.st.step, 'galaw');
  // other groups can still cut at 7999
  const g1 = 1;
  const s1 = sumingitOf(h, g1) as number;
  const idx1 = h.st.groups[g1]!.order.indexOf(s1);
  assert.ok(idx1 >= 2);
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s1}`, { kind: 'cut', r: 0, at: 0 }, h.clock.now()));
  // at deadline -> accuse
  await h.clock.advance(Math.max(0, galawStart + 8000 - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'accuse');

  // all 12 cut: ends 1.5s after last
  const h2 = makeHarness({ n: 60, fairRound: 5, seed: 22 });
  await enterRole(h2);
  await h2.clock.advance(Math.max(0, h2.st.deadline - h2.clock.now()));
  assert.equal(await settle(roundDriver.tick(h2.ctx), h2.clock), 'advanced');
  await h2.clock.advance(Math.max(0, h2.st.deadline - h2.clock.now()));
  assert.equal(await settle(roundDriver.tick(h2.ctx), h2.clock), 'advanced');
  const gs2 = h2.st.galawStart;
  // cut 11 groups at +1000, last at +2000
  for (let g = 0; g < 12; g++) {
    const s = sumingitOf(h2, g) as number;
    const at = g === 11 ? gs2 + 2000 : gs2 + 1000;
    await h2.clock.advance(Math.max(0, at - h2.clock.now()));
    roundDriver.onAction(h2.ctx, mkRow(h2, `pid-${s}`, { kind: 'cut', r: 0, at: 0 }, h2.clock.now()));
  }
  await settle(h2.send.idle(), h2.clock);
  const lastCut = gs2 + 2000;
  await h2.clock.advance(Math.max(0, lastCut + 1499 - h2.clock.now()));
  assert.equal(await settle(roundDriver.tick(h2.ctx), h2.clock), 'idle');
  await h2.clock.advance(Math.max(0, lastCut + 1500 - h2.clock.now()));
  assert.equal(await settle(roundDriver.tick(h2.ctx), h2.clock), 'advanced');
  assert.equal(h2.st.step, 'accuse');

  // bluff keeps full 8s
  const h3 = makeHarness({ n: 10, fairRound: 5, seed: 23 });
  await enterRole(h3);
  await h3.clock.advance(Math.max(0, h3.st.deadline - h3.clock.now()));
  assert.equal(await settle(roundDriver.tick(h3.ctx), h3.clock), 'advanced');
  await h3.clock.advance(Math.max(0, h3.st.deadline - h3.clock.now()));
  assert.equal(await settle(roundDriver.tick(h3.ctx), h3.clock), 'advanced');
  const gs3 = h3.st.galawStart;
  const sb = sumingitOf(h3, 0) as number;
  await h3.clock.advance(500);
  roundDriver.onAction(h3.ctx, mkRow(h3, `pid-${sb}`, { kind: 'bluff', r: 0 }, h3.clock.now()));
  await h3.clock.advance(Math.max(0, gs3 + 7999 - h3.clock.now()));
  assert.equal(await settle(roundDriver.tick(h3.ctx), h3.clock), 'idle');
  await h3.clock.advance(Math.max(0, gs3 + 8000 - h3.clock.now()));
  assert.equal(await settle(roundDriver.tick(h3.ctx), h3.clock), 'advanced');

  // fair round always 8s even with no cuts
  const h4 = makeHarness({ n: 10, fairRound: 0, seed: 24 });
  await enterRole(h4);
  assert.ok(h4.st.groups.every((g) => g.sumingit === -1));
  await h4.clock.advance(Math.max(0, h4.st.deadline - h4.clock.now()));
  assert.equal(await settle(roundDriver.tick(h4.ctx), h4.clock), 'advanced');
  await h4.clock.advance(Math.max(0, h4.st.deadline - h4.clock.now()));
  assert.equal(await settle(roundDriver.tick(h4.ctx), h4.clock), 'advanced');
  const gs4 = h4.st.galawStart;
  await h4.clock.advance(Math.max(0, gs4 + 7999 - h4.clock.now()));
  assert.equal(await settle(roundDriver.tick(h4.ctx), h4.clock), 'idle');
  await h4.clock.advance(Math.max(0, gs4 + 8000 - h4.clock.now()));
  assert.equal(await settle(roundDriver.tick(h4.ctx), h4.clock), 'advanced');
});

test('cut validation: before galaw ignored; non-sumingit ignored; second ignored; invalid at ignored then valid accepted', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 31 });
  await enterRole(h);
  // cut during role ignored
  const s0 = sumingitOf(h, 0) as number;
  const before = JSON.stringify(h.st.groups[0]);
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 0, at: 0 }, h.clock.now()));
  assert.equal(JSON.stringify(h.st.groups[0]), before);
  // advance to memorize, cut ignored
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 0, at: 0 }, h.clock.now()));
  assert.equal(JSON.stringify(h.st.groups[0]), before);
  // to galaw
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  const g0 = groupOf(h, s0);
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 0, at: 0 }, h.st.galawStart - 1));
  assert.equal(h.st.groups[g0]!.cutAt, null, 'a late-committed pre-galaw cut is ignored');
  // non-sumingit ignored
  const nonS = h.st.groups[g0]!.members.find((m) => m !== s0)!;
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${nonS}`, { kind: 'cut', r: 0, at: 0 }, h.clock.now()));
  assert.equal(h.st.groups[g0]!.cutAt, null);
  // invalid at: equal to index, negative, fractional, string
  const idx = h.st.groups[g0]!.order.indexOf(s0);
  assert.ok(idx >= 2);
  const badAts: unknown[] = [idx, -1, 1.5, '1'];
  for (const bad of badAts) {
    const payload = { kind: 'cut', r: 0, at: bad } as unknown as Action;
    roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, payload, h.clock.now()));
    assert.equal(h.st.groups[g0]!.cutAt, null, `bad at ${String(bad)}`);
  }
  // no line sent for invalid
  assert.equal(h.net.events.filter((e) => e.event === 'line').length, 0);
  // valid cut accepted
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 0, at: 0 }, h.clock.now()));
  assert.equal(h.st.groups[g0]!.cutAt, 0);
  assert.ok(h.st.groups[g0]!.cutTime !== null);
  await settle(h.send.idle(), h.clock);
  assert.equal(h.net.events.filter((e) => e.event === 'line').length, 1);
  const line = h.net.events.find((e) => e.event === 'line')!;
  assert.deepEqual((line.payload as { order: number[] }).order, h.st.groups[g0]!.after);
  // second cut ignored
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 0, at: 1 }, h.clock.now()));
  assert.equal(h.st.groups[g0]!.cutAt, 0);
  await settle(h.send.idle(), h.clock);
  assert.equal(h.net.events.filter((e) => e.event === 'line').length, 1);
  // stale r ignored
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 9, at: 1 }, h.clock.now()));
  assert.equal(h.st.groups[g0]!.cutAt, 0);
});

test('accuse validation: sumingit ignored; late ignored; last wins by created_at; outside group ignored; stale r ignored', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 41 });
  await enterRole(h);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'accuse');
  await settle(h.send.idle(), h.clock);
  const openAt = h.st.accuseOpenAt;
  const dur = h.st.accuseDur;
  assert.equal(dur, h.clock.scale(T.ACCUSE_MS));
  const g0 = 0;
  const s = sumingitOf(h, g0) as number;
  const members = h.st.groups[g0]!.members;
  const insp = members.filter((m) => m !== s);
  const a = insp[0]!;
  const b = insp[1]!;
  const earlyInspector = insp[2]!;
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${earlyInspector}`, { kind: 'accuse', r: 0, pick: -1 }, openAt - 50));
  assert.equal(h.st.groups[g0]!.accuse[earlyInspector]!.t, 0, 'early row time clamps to zero per D12');
  // sumingit accuse ignored
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s}`, { kind: 'accuse', r: 0, pick: a }, openAt + 100));
  assert.equal(h.st.groups[g0]!.accuse[s], undefined);
  // pick outside group ignored
  const otherSlot = h.st.groups[1]!.members[0]!;
  assert.ok(!members.includes(otherSlot));
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${a}`, { kind: 'accuse', r: 0, pick: otherSlot }, openAt + 200));
  assert.equal(h.st.groups[g0]!.accuse[a], undefined);
  // pick self ignored
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${a}`, { kind: 'accuse', r: 0, pick: a }, openAt + 300));
  assert.equal(h.st.groups[g0]!.accuse[a], undefined);
  // stale r ignored
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${a}`, { kind: 'accuse', r: 9, pick: s }, openAt + 400));
  assert.equal(h.st.groups[g0]!.accuse[a], undefined);
  // late ignored
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${a}`, { kind: 'accuse', r: 0, pick: s }, openAt + dur + 1));
  assert.equal(h.st.groups[g0]!.accuse[a], undefined);
  // last wins by created_at even when arrival differs: later created arrives first
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${a}`, { kind: 'accuse', r: 0, pick: s }, openAt + 1000));
  assert.equal(h.st.groups[g0]!.accuse[a]!.pick, s);
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${a}`, { kind: 'accuse', r: 0, pick: b }, openAt + 500));
  assert.equal(h.st.groups[g0]!.accuse[a]!.pick, s, 'earlier created_at does not overwrite');
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${b}`, { kind: 'accuse', r: 0, pick: a }, openAt + 600));
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${b}`, { kind: 'accuse', r: 0, pick: s }, openAt + 400));
  assert.equal(h.st.groups[g0]!.accuse[b]!.pick, a, 'earlier created_at does not overwrite');
});

test('early end when all inspectors answered', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 51 });
  await enterRole(h);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await settle(h.send.idle(), h.clock);
  const openAt = h.st.accuseOpenAt;
  // accuse every inspector
  for (const g of h.st.groups) {
    const insps = g.members.filter((m) => m !== g.sumingit);
    for (const slot of insps) {
      roundDriver.onAction(h.ctx, mkRow(h, `pid-${slot}`, { kind: 'accuse', r: 0, pick: -1 }, openAt + 100));
    }
  }
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'result');
});

test('RF3 restore role reuses draw and resends same roles', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 61 });
  await enterRole(h);
  const s0 = h.st.groups.map((g) => g.sumingit);
  const order0 = h.st.groups.map((g) => [...g.order]);
  const roles0 = privRoles(h).map((x) => `${x.pid}:${x.role}`).sort();
  assert.equal(h.counters.persist, 1);
  // simulate restore: new harness objects sharing same st, fresh net/send, sentStart false
  const clock2 = new FakeClock(h.clock.now(), 1);
  // advance clock2 to same now
  const net2 = new FakeNetwork(clock2);
  const send2 = new SendQueue(net2.hostTransport(), clock2);
  send2.setAudience({ players: 10, groupSizes: h.st.groups.map((g) => g.members.length) });
  const ctx2: EngineCtx = {
    ...h.ctx,
    st: h.st,
    clock: clock2,
    send: send2,
    critical: async <T>(fn: () => Promise<T>, fallback: () => T): Promise<T> => {
      try { return await fn(); } catch { return fallback(); }
    },
  };
  h.st.sentStart = false;
  const persistBefore = h.counters.persist;
  await settle(roundDriver.enter(ctx2, 'role', { restore: true }), clock2);
  assert.deepEqual(h.st.groups.map((g) => g.sumingit), s0);
  assert.deepEqual(h.st.groups.map((g) => [...g.order]), order0);
  assert.equal(h.counters.persist, persistBefore, 'restore never redraws/persists');
  const roles1 = net2.events.filter((e) => e.event === 'role').map((e) => `${(e.channel as string).slice(2)}:${(e.payload as { role: string }).role}`).sort();
  assert.deepEqual(roles1, roles0);
  // restore with sentStart true does nothing
  h.st.sentStart = true;
  const net3 = new FakeNetwork(clock2);
  const send3 = new SendQueue(net3.hostTransport(), clock2);
  const ctx3: EngineCtx = { ...ctx2, send: send3 };
  await roundDriver.enter(ctx3, 'role', { restore: true });
  assert.equal(net3.events.length, 0);
});

test('RF3 restore accuse keeps accuseOpenAt and does not resend; pre-restore accuse scores same', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 71 });
  await enterRole(h);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await settle(h.send.idle(), h.clock);
  const openAt = h.st.accuseOpenAt;
  const roomCount = h.net.events.filter((e) => e.event === 'accuse_open').length;
  assert.equal(roomCount, 1);
  // one accuse before restore
  const g0 = 0;
  const s = sumingitOf(h, g0) as number;
  const insp = h.st.groups[g0]!.members.filter((m) => m !== s)[0]!;
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${insp}`, { kind: 'accuse', r: 0, pick: -1 }, openAt + 500));
  assert.equal(h.st.groups[g0]!.accuse[insp]?.pick, -1, 'pre-restore accuse is retained');
  // restore with sentStart true: no resend, keep times
  const netLen = h.net.events.length;
  await roundDriver.enter(h.ctx, 'accuse', { restore: true });
  assert.equal(h.st.accuseOpenAt, openAt);
  assert.equal(h.net.events.length, netLen);
  // finish to result, check that accuse scored
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  const res = h.st.lastResult as unknown as ResultPayload;
  assert.ok(res.d[insp]! > 0);
  // restore with sentStart false resends accuse_open with new time
  const h2 = makeHarness({ n: 10, fairRound: 5, seed: 72 });
  await enterRole(h2);
  await h2.clock.advance(Math.max(0, h2.st.deadline - h2.clock.now()));
  assert.equal(await settle(roundDriver.tick(h2.ctx), h2.clock), 'advanced');
  await h2.clock.advance(Math.max(0, h2.st.deadline - h2.clock.now()));
  assert.equal(await settle(roundDriver.tick(h2.ctx), h2.clock), 'advanced');
  await h2.clock.advance(Math.max(0, h2.st.deadline - h2.clock.now()));
  assert.equal(await settle(roundDriver.tick(h2.ctx), h2.clock), 'advanced');
  await settle(h2.send.idle(), h2.clock);
  h2.st.sentStart = false;
  const openBefore = h2.st.accuseOpenAt;
  await h2.clock.advance(100);
  await settle(roundDriver.enter(h2.ctx, 'accuse', { restore: true }), h2.clock);
  assert.notEqual(h2.st.accuseOpenAt, openBefore);
});

test('RF3 restore result resends lastResult without rescoring', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 81 });
  await fullRoundToResult(h);
  const res = h.st.lastResult as unknown as ResultPayload;
  assert.deepEqual(h.persistedResults.at(-1), res, 'scored snapshot is persisted before result broadcast');
  const scoreBefore = [...h.st.score];
  const resultCount = h.net.events.filter((e) => e.event === 'result').length;
  assert.equal(resultCount, 1);
  h.st.sentStart = false;
  await settle(roundDriver.enter(h.ctx, 'result', { restore: true }), h.clock);
  assert.deepEqual(h.st.score, scoreBefore, 'never rescore');
  assert.equal(h.net.events.filter((e) => e.event === 'result').length, 2);
  assert.deepEqual(h.st.lastResult, res);
  // sentStart true does nothing
  const len = h.net.events.length;
  h.st.sentStart = true;
  await roundDriver.enter(h.ctx, 'result', { restore: true });
  assert.equal(h.net.events.length, len);
  // fresh double-enter guard: second fresh enter does not double score
  h.st.sentStart = false;
  const sc2 = [...h.st.score];
  await settle(roundDriver.enter(h.ctx, 'result'), h.clock);
  assert.deepEqual(h.st.score, sc2);
});

test('secrecy: no s/sumingit before result; line allowed', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 91 });
  await enterRole(h);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  // cut in galaw
  const s = sumingitOf(h, 0) as number;
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s}`, { kind: 'cut', r: 0, at: 0 }, h.clock.now()));
  await settle(h.send.idle(), h.clock);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await settle(h.send.idle(), h.clock);
  const beforeResult = h.net.events.filter((e) => e.event !== 'result');
  for (const e of beforeResult) {
    const p = e.payload as Record<string, unknown>;
    assert.ok(!('s' in p), `event ${e.event} has s`);
    assert.ok(!('sumingit' in p), `event ${e.event} has sumingit`);
  }
  // roles: S only to sumingit pid
  for (const e of h.net.events.filter((e) => e.event === 'role')) {
    const pid = (e.channel as string).slice(2);
    const role = (e.payload as { role: string }).role;
    const slot = Number(pid.split('-')[1]);
    const g = groupOf(h, slot);
    const sum = sumingitOf(h, g);
    if (role === 'S') assert.equal(slot, sum);
    else assert.notEqual(slot, sum);
  }
  // line allowed
  assert.ok(h.net.events.some((e) => e.event === 'line'));
});

test('speed 0.4 keeps the role presentation at its full length while galaw runs at 3.2s', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 101, speed: 0.4 });
  await enterRole(h);
  const rs = roomPayloads(h, 'round_start')[0]!.payload as { wr: number };
  assert.equal(rs.wr, T.ROLE_MS);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'galaw');
  assert.equal(h.st.deadline - h.st.galawStart, 3200);
});

test('skip during accuse produces a result; skip sets deadline to now', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 111 });
  await enterRole(h);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await settle(h.send.idle(), h.clock);
  assert.equal(h.st.step, 'accuse');
  roundDriver.skip(h.ctx);
  assert.equal(h.st.deadline, h.clock.now());
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'result');
  assert.equal(h.st.deadline, h.clock.now() + T.ROUND_RESULT_MS);
});

test('silent inspector gives sumingit +50 and scores 0 himself', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 121 });
  await enterRole(h);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await settle(h.send.idle(), h.clock);
  // no accuses at all: all silent
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  const res = h.st.lastResult as unknown as ResultPayload;
  for (const g of h.st.groups) {
    if (g.sumingit === -1) continue;
    const insps = g.members.filter((m) => m !== g.sumingit);
    for (const slot of insps) assert.equal(res.d[slot], 0);
    assert.equal(res.d[g.sumingit], 50 * insps.length);
  }
});

test('group with 3 active players still completes', async () => {
  const h = makeHarness({ n: 6, fairRound: 5, seed: 131 });
  assert.equal(h.st.groups.length, 2);
  for (const g of h.st.groups) assert.equal(g.members.length, 3);
  await fullRoundToResult(h);
  assert.equal(h.st.step, 'result');
  assert.ok(h.st.lastResult !== null);
});

test('[D43] a rejected private/order send warns and still sets the step clock', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 151 });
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
  await roundDriver.enter(ctx2, 'role');
  assert.deepEqual(rooms, ['round_start'], 'round_start is still sent through critical');
  assert.equal(h.st.sentStart, true);
  assert.equal(h.st.stepStart, h.clock.now());
  assert.equal(h.st.deadline, h.st.stepStart + T.ROLE_MS);
  // the step clock survived: the next tick starts memorize instead of rushing the whole round
  await h.clock.advance(T.ROLE_MS - 1);
  assert.equal(await roundDriver.tick(ctx2), 'idle');
  await h.clock.advance(1);
  assert.equal(await roundDriver.tick(ctx2), 'advanced');
  assert.equal(h.st.step, 'memorize');
  assert.equal(h.st.deadline, h.st.stepStart + T.ROLE_MS + h.clock.scale(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS));
  // the same for the `line` send: a failing group send must not become an unhandled rejection
  await h.clock.advance(h.clock.scale(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS));
  assert.equal(await roundDriver.tick(ctx2), 'advanced');
  assert.equal(h.st.step, 'galaw');
  const s0 = h.st.groups[0]!.sumingit as number;
  assert.ok(h.st.groups[0]!.order.indexOf(s0) >= 2);
  roundDriver.onAction(ctx2, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 0, at: 0 }, h.st.galawStart + 1000));
  assert.equal(h.st.groups[0]!.cutAt, 0, 'the cut is recorded even when its line send fails');
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
});

test('§6 first action wins: a recorded bluff blocks any later cut or bluff from that group', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 161 });
  await enterRole(h);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'galaw');
  const g0 = 0;
  const g1 = 1;
  const s0 = sumingitOf(h, g0) as number;
  const s1 = sumingitOf(h, g1) as number;
  assert.ok(h.st.groups[g0]!.order.indexOf(s0) >= 2);
  const inGalaw = h.st.galawStart + 1000;   // a created_at the cut handler accepts, independent of drift
  // an Inspector's bluff is ignored: it can never block his group's Sumingit
  const nonS = h.st.groups[g0]!.members.find((m) => m !== s0)!;
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${nonS}`, { kind: 'bluff', r: 0 }, inGalaw));
  assert.notEqual(h.st.groups[g0]!.bluff, true);
  // the Sumingit bluffs, then tries to cut: the bluff wins
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'bluff', r: 0 }, inGalaw));
  assert.equal(h.st.groups[g0]!.bluff, true, 'the bluff is recorded');
  const afterBluff = JSON.stringify(h.st.groups[g0]);
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'cut', r: 0, at: 0 }, inGalaw + 1));
  assert.equal(h.st.groups[g0]!.cutAt, null, 'a cut after the bluff is ignored');
  assert.equal(h.st.groups[g0]!.cutTime, null);
  assert.equal(JSON.stringify(h.st.groups[g0]), afterBluff, 'no later action changes the group');
  // a second bluff changes nothing either
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s0}`, { kind: 'bluff', r: 0 }, inGalaw + 2));
  assert.equal(JSON.stringify(h.st.groups[g0]), afterBluff);
  // no `line` was sent and galaw still runs its full 8 s (a bluff never ends it early)
  await settle(h.send.idle(), h.clock);
  assert.equal(h.net.events.filter((e) => e.event === 'line').length, 0);
  await h.clock.advance(Math.max(0, h.st.galawStart + 7999 - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'idle');
  // another group cuts first, then bluffs: the cut stands and the bluff is ignored
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s1}`, { kind: 'cut', r: 0, at: 0 }, inGalaw));
  assert.equal(h.st.groups[g1]!.cutAt, 0);
  const cutTime1 = h.st.groups[g1]!.cutTime;
  roundDriver.onAction(h.ctx, mkRow(h, `pid-${s1}`, { kind: 'bluff', r: 0 }, inGalaw + 1));
  assert.notEqual(h.st.groups[g1]!.bluff, true);
  assert.equal(h.st.groups[g1]!.cutAt, 0);
  assert.equal(h.st.groups[g1]!.cutTime, cutTime1);
  // the bluff did not consume the group's cut slot for the rest of the round
  await h.clock.advance(Math.max(0, h.st.galawStart + 8000 - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'accuse');
});

test('memorize extends deadline and sets galawStart; galaw deadline from galawStart', async () => {
  const h = makeHarness({ n: 10, fairRound: 5, seed: 141 });
  await enterRole(h);
  const roleDeadline = h.st.deadline;
  await h.clock.advance(Math.max(0, roleDeadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'memorize');
  assert.equal(h.st.deadline, roleDeadline + h.clock.scale(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS));
  assert.equal(h.st.galawStart, h.st.deadline);
  await h.clock.advance(Math.max(0, h.st.deadline - h.clock.now()));
  assert.equal(await settle(roundDriver.tick(h.ctx), h.clock), 'advanced');
  assert.equal(h.st.step, 'galaw');
  assert.equal(h.st.deadline, h.st.galawStart + h.clock.scale(8000));
});
