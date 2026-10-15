// Task 2.4 — full-game simulation tests, written from the spec (SPEC §§5, 6, 9, 12),
// not from the engine. They FAIL until the Wave 2a engine (Tasks 2.1-2.3) lands;
// that failure is expected (plan Step 2).
// Imports ONLY the public surface: harness, audits, protocol types, mulberry32.
// NEVER lib/engine/round|puzzle|final.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runGame } from './harness';
import type { GameLog } from './harness';
import { auditPacing, auditSecrecy } from './audits';
import { T } from '../../lib/protocol';
import type {
  EvFinal,
  PuzzleResultPayload,
  ResultPayload,
  EvRoundStart,
  EvPuzzleStart,
} from '../../lib/protocol';

function roundResults(log: GameLog): ResultPayload[] {
  return log.results
    .filter((r) => r.kind === 'result')
    .map((r) => r.payload as ResultPayload);
}

function puzzleResults(log: GameLog): PuzzleResultPayload[] {
  return log.results
    .filter((r) => r.kind === 'puzzle_result')
    .map((r) => r.payload as PuzzleResultPayload);
}

function sendPayloads(log: GameLog, event: string): unknown[] {
  return log.net.events
    .filter((e) => e.kind === 'send' && e.event === event)
    .map((e) => e.payload);
}

function startGrp(log: GameLog): number[] {
  const start = sendPayloads(log, 'start')[0] as { grp: number[] };
  return start.grp;
}

function expectedPodium(tot: number[]): Array<[number, number]> {
  return tot
    .map((total, slot) => [slot, total] as [number, number])
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 3);
}

test('1. n=60,seed=1: reaches final; 3 round + 3 puzzle results; podium is top 3 by total', async () => {
  const log = await runGame({ n: 60, seed: 1 });
  assert.ok(log.finalPayload !== null, 'final event arrived');
  const rounds = roundResults(log);
  const puzzles = puzzleResults(log);
  assert.equal(rounds.length, 3);
  assert.equal(puzzles.length, 3);
  assert.deepEqual(
    rounds.map((r) => r.r).sort(),
    [0, 1, 2],
  );
  assert.deepEqual(
    puzzles.map((p) => p.p).sort(),
    [0, 1, 2],
  );
  const final = log.finalPayload as EvFinal;
  assert.deepEqual(final.podium, expectedPodium(final.tot));
  // The host break: the game stopped after the round phase and only the host started the puzzles.
  assert.ok(log.awaitingNextAt !== null, 'the engine reported the break (awaitingNext)');
  assert.ok(log.hostResumeAt !== null, 'the simulated host started the next game');
  assert.ok(
    log.hostResumeAt >= log.awaitingNextAt,
    `the host acted only after the break (break=${log.awaitingNextAt} host=${log.hostResumeAt})`,
  );
  const firstPuzzle = log.net.events.find((event) => event.kind === 'send' && event.event === 'puzzle_start');
  assert.ok(
    firstPuzzle !== undefined && firstPuzzle.at >= log.hostResumeAt,
    'the puzzle phase started only after the host acted',
  );
});

test('2. [RF1] n=4,10,13,14,17,59 all reach final', async () => {
  for (const n of [4, 10, 13, 14, 17, 59]) {
    const log = await runGame({ n, seed: 4 });
    assert.ok(log.finalPayload !== null, `n=${n} reached final`);
    assert.equal(roundResults(log).length, 3, `n=${n} has 3 round results`);
    assert.equal(puzzleResults(log).length, 3, `n=${n} has 3 puzzle results`);
    if (n === 4) {
      const groups = startGrp(log).reduce<number[]>((counts, g) => {
        counts[g] = (counts[g] ?? 0) + 1;
        return counts;
      }, []);
      assert.deepEqual(groups, [2, 2], 'four players form two groups of two');
      const orders = sendPayloads(log, 'order') as Array<{ r: number; order: number[] }>;
      for (const result of roundResults(log).filter((r) => !r.s.every((slot) => slot === -1))) {
        result.s.forEach((sumingit, g) => {
          if (sumingit < 0) return;
          const order = orders.find((row) => row.r === result.r && row.order.includes(sumingit));
          assert.ok(order, `round ${result.r} group ${g} has an opening order`);
          assert.equal(order.order.indexOf(sumingit), 1, 'Sumingit can cut from index 1');
        });
      }
      const lines = sendPayloads(log, 'line') as Array<{ r: number }>;
      assert.ok(lines.length > 0, 'two-player groups complete at least one real cut');
    }
  }
});

test('3. no repeated Sumingit; fair round all -1; totals equal sum of d; bots really cut', async () => {
  const log = await runGame({ n: 60, seed: 7 });
  const rounds = roundResults(log);
  assert.equal(rounds.length, 3);
  const fair = rounds.filter((r) => r.s.every((s) => s === -1));
  assert.equal(fair.length, 1, 'exactly one fair round');
  // No slot is the Sumingit twice in its group.
  const seenByGroup = new Map<number, Set<number>>();
  for (const r of rounds) {
    r.s.forEach((s, g) => {
      if (s === -1) return;
      let set = seenByGroup.get(g);
      if (set === undefined) {
        set = new Set<number>();
        seenByGroup.set(g, set);
      }
      assert.ok(!set.has(s), `group ${g}: slot ${s} is Sumingit twice`);
      set.add(s);
    });
  }
  // Every final total equals the sum of the per-result deltas the players saw.
  const final = log.finalPayload as EvFinal;
  const sum: number[] = new Array<number>(60).fill(0);
  for (const r of log.results) {
    const d = (r.payload as ResultPayload).d;
    d.forEach((delta, slot) => {
      sum[slot] = (sum[slot] ?? 0) + delta;
    });
  }
  assert.deepEqual(final.tot, sum);
  // Bots really cut: every non-fair round has at least one group line event.
  const lines = sendPayloads(log, 'line') as Array<{ r: number }>;
  assert.ok(lines.length > 0, 'non-vacuous: at least one cut happened');
  for (const r of rounds) {
    if (r.s.every((s) => s === -1)) continue;
    assert.ok(
      lines.some((l) => l.r === r.r),
      `round ${r.r} has a cut line`,
    );
  }
});

test('4. auditSecrecy (D32): clean on a full game; line events are allowed', async () => {
  const log = await runGame({ n: 60, seed: 11 });
  assert.ok(log.finalPayload !== null);
  const lines = sendPayloads(log, 'line');
  assert.ok(lines.length > 0, 'non-vacuous: cuts happened, line events exist');
  assert.deepEqual(auditSecrecy(log), []);
});

test('5. auditPacing: n=60 saturated chat stays under budget; payloads under 6 KB', async () => {
  const log = await runGame({ n: 60, seed: 11, chat: true });
  assert.ok(log.finalPayload !== null);
  const chats = log.net.events.filter((e) => e.event === 'chat');
  assert.ok(chats.length > 100, `non-vacuous: saturated chat sent (${chats.length} chat events)`);
  const rooms = log.net.events.filter((e) => e.kind === 'send' && e.channel.startsWith('room-'));
  assert.ok(rooms.length >= 10, `non-vacuous: room traffic exists (${rooms.length} sends)`);
  assert.deepEqual(auditPacing(log), []);
});

test('6. snapshot size stays under 50 KB at every step', async () => {
  const log = await runGame({ n: 13, seed: 3 });
  assert.ok(log.finalPayload !== null);
  assert.ok(log.snapshotBytes.length > 5, 'non-vacuous: several steps recorded');
  for (const b of log.snapshotBytes) {
    assert.ok(b <= 50_000, `snapshot ${b} bytes <= 50_000`);
  }
});

test('7. [RF3] restore at 0/20/45/70/100 sim-s: same game, no double scoring, lobby keeps room', async () => {
  const clean = await runGame({ n: 24, seed: 5 });
  const restored = await runGame({ n: 24, seed: 5, restoreAt: [0, 20, 45, 70, 100] });
  assert.ok(clean.finalPayload !== null && restored.finalPayload !== null);
  // [RF3] the break survives the mid-game restores and the host still starts the second game.
  assert.ok(restored.awaitingNextAt !== null, 'the break happened after the restores');
  assert.ok(restored.hostResumeAt !== null, 'the simulated host started the second game after the restores');
  assert.ok(restored.hostResumeAt >= restored.awaitingNextAt);
  const cf = clean.finalPayload as EvFinal;
  const rf = restored.finalPayload as EvFinal;
  // Same players survived the lobby restore.
  assert.deepEqual(restored.pids, clean.pids);
  assert.deepEqual(restored.slots, clean.slots);
  // No double scoring: totals/ranks/podium identical.
  assert.deepEqual(rf.tot, cf.tot);
  assert.deepEqual(rf.rk, cf.rk);
  assert.deepEqual(rf.podium, cf.podium);
  // Same draws: identical Sumingits per round and identical puzzle options.
  assert.deepEqual(
    roundResults(restored).map((r) => r.s),
    roundResults(clean).map((r) => r.s),
  );
  const optsOf = (log: GameLog): string[] =>
    sendPayloads(log, 'puzzle')
      .map((p) => JSON.stringify((p as { opts: unknown }).opts))
      .sort();
  assert.deepEqual(optsOf(restored), optsOf(clean));
  // Totals still equal the sum of deltas (no double scoring through restores).
  const sum: number[] = new Array<number>(24).fill(0);
  for (const r of restored.results) {
    const d = (r.payload as ResultPayload).d;
    d.forEach((delta, slot) => {
      sum[slot] = (sum[slot] ?? 0) + delta;
    });
  }
  assert.deepEqual(rf.tot, sum);
});

test('8. [RF2] reconnect sync matches engine; late grp join gets order; drops recover', async () => {
  const log = await runGame({
    n: 24,
    seed: 9,
    lateGroupJoinSlots: [3],
    dropDeliveries: [
      { slot: 5, event: 'accuse_open' },
      { slot: 6, event: 'result' },
    ],
  });
  assert.ok(log.finalPayload !== null);
  const seen = log.seen;
  // Reconnects happened: several syncs were received (harness self-checks their content).
  const syncs = [...seen.values()].flat().filter((e) => e.event === 'sync');
  assert.ok(syncs.length >= 3, `non-vacuous: reconnect syncs arrived (${syncs.length})`);
  // Late grp join: slot 3 received a sync carrying its round order.
  const lateSyncs = (seen.get(3) ?? []).filter((e) => e.event === 'sync');
  const withOrder = lateSyncs.filter((e) => {
    const p = e.payload as { order?: unknown[] };
    return Array.isArray(p.order) && p.order.length > 0;
  });
  assert.ok(withOrder.length >= 1, 'late joiner received sync with order');
  const orderEvents = sendPayloads(log, 'order') as Array<{ r: number; order: number[] }>;
  for (const s of withOrder) {
    const p = s.payload as { r: number; order: number[] };
    assert.ok(
      orderEvents.some((o) => o.r === p.r && JSON.stringify(o.order) === JSON.stringify(p.order)),
      'sync order matches the broadcast order event',
    );
  }
  // Lost accuse_open recovered at the next step event (result of the same round).
  const evts5 = (seen.get(5) ?? []).map((e) => `${e.event}`);
  const rounds = roundResults(log);
  const missedAccuse = rounds.some((r) => {
    const gotAccuse = (seen.get(5) ?? []).some(
      (e) => e.event === 'accuse_open' && (e.payload as { r: number }).r === r.r,
    );
    const gotResult = (seen.get(5) ?? []).some(
      (e) => e.event === 'result' && (e.payload as { r: number }).r === r.r,
    );
    return !gotAccuse && gotResult;
  });
  assert.ok(missedAccuse, `slot 5 missed an accuse_open but saw its result (${evts5.join(',')})`);
  // Lost result recovered at a later step event.
  const evts6 = seen.get(6) ?? [];
  const resultIdx = evts6.findIndex((e) => e.event === 'result');
  const later = resultIdx === -1 ? evts6 : evts6.slice(resultIdx + 1);
  assert.ok(
    later.some((e) => e.event === 'puzzle_start' || e.event === 'round_start' || e.event === 'final'),
    'slot 6 recovered at a later step event after its lost result',
  );
});

test('9. [RF5] throttled host (3 x 8 s blackouts): completes; accuse windows bounded', async () => {
  const base = await runGame({ n: 24, seed: 5 });
  const dark = await runGame({ n: 24, seed: 5, hostBlackouts: 3 });
  assert.ok(base.finalPayload !== null && dark.finalPayload !== null);
  const opens = new Map<number, number>();
  const closes = new Map<number, number>();
  for (const e of dark.net.events) {
    if (e.kind !== 'send' || !e.channel.startsWith('room-')) continue;
    if (e.event === 'accuse_open') opens.set((e.payload as { r: number }).r, e.at);
    if (e.event === 'result') closes.set((e.payload as { r: number }).r, e.at);
  }
  assert.equal(opens.size, 3);
  for (const [r, t0] of opens) {
    const t1 = closes.get(r);
    assert.ok(t1 !== undefined, `round ${r} has a result`);
    assert.ok(
      (t1 as number) - t0 <= 15_000 + 8_000 + T.TICK_MS,
      `round ${r} accuse window bounded (${(t1 as number) - t0} ms)`,
    );
  }
  assert.ok(
    Math.abs(dark.simSeconds - base.simSeconds) <= 30,
    `blackout duration within 30 s (base=${base.simSeconds}s dark=${dark.simSeconds}s)`,
  );
});

test('10. dropped players: silent Inspectors score 0; Sumingit gets +50 each; 3-active group completes', async () => {
  const log = await runGame({ n: 60, seed: 21, dropPids: [0, 12] });
  assert.ok(log.finalPayload !== null);
  const grp = startGrp(log);
  // Slots 0 and 12 share group 0 (slot % G), leaving 3 active players there.
  assert.equal(grp[0], grp[12]);
  const members0 = grp.map((g, slot) => (g === grp[0] ? slot : -1)).filter((s) => s >= 0);
  assert.deepEqual(members0, [0, 12, 24, 36, 48]);
  for (const r of roundResults(log)) {
    const g0 = grp[0] as number;
    const s0 = r.s[g0] as number;
    for (const slot of [0, 12]) {
      if (s0 !== slot) {
        assert.equal(r.d[slot], 0, `round ${r.r}: dropped Inspector ${slot} scores 0`);
      }
    }
    // Per-group Sumingit consistency: +50 per wrong-or-silent Inspector.
    r.s.forEach((s, g) => {
      if (s === -1) return;
      const members = grp.map((gg, slot) => (gg === g ? slot : -1)).filter((x) => x >= 0);
      const fooled = members.filter((m) => m !== s && (r.d[m] as number) <= 0).length;
      assert.equal(r.d[s], 50 * fooled, `round ${r.r} group ${g}: Sumingit earns +50 per fooled`);
    });
  }
});

test('11. fast mode keeps readable instructions while retaining its active game speed; phone steps correct', async () => {
  const base = await runGame({ n: 24, seed: 5 });
  const fast = await runGame({ n: 24, seed: 5, speed: 0.4 });
  assert.ok(base.finalPayload !== null && fast.finalPayload !== null);
  // The virtual-phone step check runs inside the harness on every tick and
  // throws on mismatch, so completing both games means it held throughout.
  assert.ok(fast.simSeconds < base.simSeconds);
  const normalRound = sendPayloads(base, 'round_start')[0] as EvRoundStart;
  const fastRound = sendPayloads(fast, 'round_start')[0] as EvRoundStart;
  assert.equal(normalRound.wr, T.ROLE_MS);
  assert.equal(fastRound.wr, normalRound.wr, 'instruction time is not accelerated');
  assert.equal(normalRound.wa, T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS);
  assert.equal(normalRound.wm, T.GALAW_MS);
  assert.equal(normalRound.wc, T.ACCUSE_MS);
  assert.equal(fastRound.wa, (T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS) * 0.4);
  assert.equal(fastRound.wm, T.GALAW_MS * 0.4);
  assert.equal(fastRound.wc, T.ACCUSE_MS * 0.4);
  const normalPuzzle = sendPayloads(base, 'puzzle_start')[0] as EvPuzzleStart;
  const fastPuzzle = sendPayloads(fast, 'puzzle_start')[0] as EvPuzzleStart;
  assert.equal(normalPuzzle.wans, T.PUZ_ANSWER_MS);
  assert.equal(fastPuzzle.wans, T.PUZ_ANSWER_MS * 0.4);
  assert.equal(normalPuzzle.dur - normalPuzzle.wans - T.PUZ_STEP_MS, T.PUZ_WATCH_MS);
  assert.equal(fastPuzzle.dur - fastPuzzle.wans - T.PUZ_STEP_MS * 0.4, T.PUZ_WATCH_MS, 'puzzle introduction remains readable');
  const breaks = fast.net.events.filter((event) => event.kind === 'send' && event.event === 'game_break');
  assert.equal(breaks.length, 1);
  const firstPuzzle = fast.net.events.find((event) => event.kind === 'send' && event.event === 'puzzle_start');
  assert.ok(firstPuzzle !== undefined && firstPuzzle.at - breaks[0]!.at >= 2000, 'only the simulated host starts the second game');
  assert.ok(fast.awaitingNextAt !== null, 'fast mode stops at the break too');
  assert.ok(fast.hostResumeAt !== null, 'the simulated host resumed in fast mode');
  assert.ok(fast.hostResumeAt >= fast.awaitingNextAt, 'the host acted only after the break');
  assert.ok(firstPuzzle !== undefined && firstPuzzle.at >= fast.hostResumeAt, 'the second game waited for the host');
  assert.deepEqual((fast.finalPayload as EvFinal).podium.length, 3);
});

test('12. [RF4] commit jitter loses no accuse: every in-window Inspector accuse is scored', async () => {
  const log = await runGame({ n: 24, seed: 5, commitJitter: true });
  assert.ok(log.finalPayload !== null);
  assert.equal(roundResults(log).length, 3);
  assert.equal(puzzleResults(log).length, 3);
  // The harness records every accuse submission with its created_at and throws
  // when an in-window Inspector accuse is unscored, so reaching final proves it.
});
