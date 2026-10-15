import { T, GNAMES } from '../protocol';
import type { EvSync } from '../protocol';
import { rankSlots, rankMoves, topN } from '../rank';
import type { HostState, Slot } from '../types';
import type { HostView } from '../contracts';

function scaled(ms: number, speed: number): number {
  return ms * speed;
}

function buildNicksGrp(st: HostState): { nicks: string[]; grp: number[]; n: number } {
  const n = st.players.length;
  if (n === 0) return { nicks: [], grp: [], n: 0 };
  const maxSlot = st.players.reduce((a, p) => (p.slot > a ? p.slot : a), 0);
  const size = maxSlot + 1;
  const nicks: string[] = new Array<string>(size).fill('');
  // -1 = the slot belongs to no group (a player whose join committed after the host's last pull
  // was still included in "Simulan"; he must never inherit group 0's order/line/puzzle).
  const grp: number[] = new Array<number>(size).fill(-1);
  for (const p of st.players) {
    nicks[p.slot] = p.nick;
  }
  if (st.groups.length > 0) {
    for (const g of st.groups) {
      for (const s of g.members) {
        if (s >= 0 && s < size) grp[s] = g.g;
      }
    }
  }
  return { nicks, grp, n: size };
}

function groupOfSlot(st: HostState, slot: Slot, grp: number[]): number {
  for (const g of st.groups) {
    if (g.members.includes(slot)) return g.g;
  }
  const v = grp[slot];
  return typeof v === 'number' ? v : -1;
}

function windowFields(speed: number): { wr: number; wa: number; wm: number; wc: number; wans: number } {
  return {
    wr: T.ROLE_MS,
    wa: scaled(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS, speed),
    wm: scaled(T.GALAW_MS, speed),
    wc: scaled(T.ACCUSE_MS, speed),
    wans: scaled(T.PUZ_ANSWER_MS, speed),
  };
}

function ranksOf(st: HostState): { tot: number[]; rk: number[]; mv: number[] } {
  const tot = st.score.slice();
  if (tot.length === 0) return { tot: [], rk: [], mv: [] };
  const { rk } = rankSlots(tot);
  const mv = rankMoves(st.prevRank, rk);
  return { tot, rk, mv };
}

export function buildSync(st: HostState, slot: Slot, serverNow = 0): EvSync {
  const { nicks, grp } = buildNicksGrp(st);
  const g = groupOfSlot(st, slot, grp);
  const w = windowFields(st.speed);
  const { tot, rk, mv } = ranksOf(st);

  let t0 = st.stepStart;
  let dur = st.deadline > st.stepStart ? st.deadline - st.stepStart : 0;

  if (st.phase === 'round') {
    if (st.step === 'accuse') {
      t0 = st.accuseOpenAt;
      dur = st.accuseDur;
    } else if (st.step === 'result') {
      t0 = st.stepStart;
      dur = st.deadline > st.stepStart ? st.deadline - st.stepStart : 0;
    } else if (st.step === 'role') {
      // [RF2] this round's own frame: t0 is the `round_start` send time. `galawStart` still holds the
      // PREVIOUS round's memorize deadline (round.ts only writes it on `memorize`), so deriving the
      // role window from it would put t0/dur ~28 s in the past and a refreshing phone would compute
      // the wrong step.
      t0 = st.stepStart;
      dur = st.deadline > st.stepStart ? st.deadline - st.stepStart : 0;
    } else {
      const base = st.galawStart > 0 ? st.galawStart - w.wr - w.wa : st.stepStart;
      t0 = base;
      dur = st.deadline > base ? st.deadline - base : 0;
    }
  } else if (st.phase === 'puzzle') {
    const pz = g >= 0 && st.groups.length > 0 ? st.puzzles[g]?.[st.r] : undefined;
    if (pz !== undefined) {
      const opsLen = pz.ops.length;
      const watchDur = T.PUZ_WATCH_MS + scaled(opsLen * T.PUZ_STEP_MS, st.speed);
      const totalDur = watchDur + w.wans;
      const watchT0 = st.answerOpenAt > 0 ? st.answerOpenAt - watchDur : st.stepStart;
      t0 = watchT0;
      dur = totalDur;
    } else {
      t0 = st.stepStart;
      dur = st.deadline > st.stepStart ? st.deadline - st.stepStart : 0;
    }
  } else {
    t0 = st.stepStart;
    dur = st.deadline > st.stepStart ? st.deadline - st.stepStart : 0;
  }

  let role: EvSync['role'] = undefined;
  if (st.phase === 'round') {
    const gg = st.groups.find((x) => x.g === g);
    if (gg !== undefined) {
      role = gg.sumingit === slot ? 'S' : 'I';
    }
  }

  let order: Slot[] | undefined;
  let line: { order: Slot[]; at: number } | undefined;
  if (st.phase === 'round' && g >= 0) {
    const gg = st.groups.find((x) => x.g === g);
    if (gg !== undefined && gg.order.length > 0) order = gg.order.slice();
    if (gg !== undefined && gg.cutAt !== null) {
      line = { order: gg.after.slice(), at: gg.cutAt };
    }
  }

  let puzzle: EvSync['puzzle'] = undefined;
  if (st.phase === 'puzzle' && g >= 0) {
    const pz = st.puzzles[g]?.[st.r];
    if (pz !== undefined) {
      puzzle = {
        p: st.r,
        names: pz.names.slice(),
        ops: pz.ops.map((o) => ({ ...o })),
        ask: pz.ask,
        opts: pz.opts.map((o) => o.slice()),
      };
    }
  }

  let result: EvSync['result'] = undefined;
  if (st.step === 'result' && st.lastResult !== null) {
    result = JSON.parse(JSON.stringify(st.lastResult)) as EvSync['result'];
  }

  let answered = false;
  if (st.phase === 'round' && (st.step === 'accuse' || st.step === 'result')) {
    const gg = st.groups.find((x) => x.g === g);
    answered = gg !== undefined && gg.accuse[slot] !== undefined;
  } else if (st.phase === 'puzzle' && (st.step === 'answer' || st.step === 'result')) {
    answered = st.pzAnswers[slot] !== undefined;
  }

  let podium: EvSync['podium'] = undefined;
  if (st.phase === 'final') {
    podium = topN(st.score, 3);
  }

  const sync: EvSync = {
    // The phone-facing name of `HostState.awaitingNext` (the player reducer reads this field).
    awaitingNextGame: st.awaitingNext === true,
    phase: st.phase as EvSync['phase'],
    step: st.step,
    r: st.r,
    p: st.phase === 'round' ? 0 : st.r,
    t0,
    dur,
    slot,
    g,
    nicks: nicks.slice(),
    grp: grp.slice(),
    wr: w.wr,
    wa: w.wa,
    wm: w.wm,
    wc: w.wc,
    wans: w.wans,
    tot: tot.slice(),
    rk: rk.slice(),
    mv: mv.slice(),
    chatOn: st.chatOn,
    answered,
    serverNow,
  };
  if (order !== undefined) sync.order = order;
  if (line !== undefined) sync.line = line;
  if (puzzle !== undefined) sync.puzzle = puzzle;
  if (result !== undefined) sync.result = result;
  if (role !== undefined) sync.role = role;
  if (podium !== undefined) sync.podium = podium;
  return sync;
}

export function buildView(st: HostState, serverNow = 0): HostView {
  const { nicks, grp } = buildNicksGrp(st);
  const { rk, mv } = ranksOf(st);
  const players = st.players
    .slice()
    .sort((a, b) => a.slot - b.slot)
    .map((p) => ({
      slot: p.slot,
      nick: p.nick,
      g: st.groups.length > 0 ? (grp[p.slot] as number) : null,
    }));

  const showSecret = st.phase === 'round' && st.step === 'result';

  const groups = st.groups.map((gg) => {
    let answered = 0;
    let of = gg.members.length;
    if (st.phase === 'round' && st.step === 'accuse') {
      answered = Object.values(gg.accuse).filter((v) => v !== undefined).length;
      // Spec §8: the host screen never shows roles or the Sumingit before the result step. A fair
      // round has no Sumingit, so subtracting one would shrink only the fair round's denominator
      // ("x / 60" vs "x / 48") and identify it while the accuse window is still open.
      of = gg.members.length;
    } else if (st.phase === 'round' && st.step === 'result') {
      answered = Object.values(gg.accuse).filter((v) => v !== undefined).length;
      of = gg.members.length - (gg.sumingit !== -1 ? 1 : 0);
    } else if (st.phase === 'puzzle' && (st.step === 'answer' || st.step === 'result')) {
      answered = gg.members.filter((s) => st.pzAnswers[s] !== undefined).length;
      of = gg.members.length;
    }
    const base = {
      g: gg.g,
      name: (GNAMES[gg.g % GNAMES.length] as string) ?? `Grupo ${gg.g + 1}`,
      // The post-cut line only reaches the shared host screen at the result step; before that the
      // chip that moved would name the Sumingit (GroupCard highlights it).
      order: (showSecret && gg.cutAt !== null ? gg.after : gg.order).slice(),
      answered,
      of,
    };
    if (showSecret) {
      const last = st.lastResult;
      const correct = last !== null && 'r' in last
        ? gg.members.filter((s) => s !== gg.sumingit && (last.d[s] ?? 0) > 0).length
        : 0;
      return { ...base, sumingit: gg.sumingit, cut: gg.cutAt !== null, correct };
    }
    if (st.phase === 'puzzle' && st.step === 'result') {
      const last = st.lastResult;
      const correct = last !== null && 'p' in last
        ? gg.members.filter((s) => last.d[s] === 150).length
        : 0;
      return { ...base, correct };
    }
    return base;
  });

  let answeredTotal = 0;
  let expectedTotal = 0;
  for (const g of groups) {
    answeredTotal += g.answered;
    expectedTotal += g.of;
  }

  const timer = st.deadline > 0 ? { t0: st.stepStart, dur: Math.max(0, st.deadline - st.stepStart) } : null;

  let puzzle: HostView['puzzle'];
  if (st.phase === 'puzzle' && st.puzzles[0]?.[st.r] !== undefined) {
    const pz = st.puzzles[0]![st.r]!;
    const wans = scaled(T.PUZ_ANSWER_MS, st.speed);
    const watchDur = T.PUZ_WATCH_MS + scaled(pz.ops.length * T.PUZ_STEP_MS, st.speed);
    puzzle = {
      p: st.r,
      names: pz.names.slice(),
      ops: pz.ops.map((op) => ({ ...op })),
      ask: pz.ask,
      opts: pz.opts.map((option) => option.slice()),
      t0: st.answerOpenAt > 0 ? st.answerOpenAt - watchDur : st.stepStart,
      dur: watchDur + wans,
      wans,
    };
  }

  const topRows = topN(st.score, 10);
  const top10 = topRows.map(([s, total]) => ({
    slot: s,
    nick: nicks[s] ?? '',
    group: (grp[s] as number) ?? 0,
    total,
    rank: (rk[s] as number) ?? 0,
    mv: (mv[s] as number) ?? 0,
  }));

  const podium =
    st.phase === 'final'
      ? topN(st.score, 3).map(([s, total]) => ({
          slot: s,
          nick: nicks[s] ?? '',
          group: (grp[s] as number) ?? 0,
          total,
        }))
      : undefined;

  return {
    code: st.code,
    awaitingNext: st.awaitingNext === true,
    // Compatibility alias of `awaitingNext` (scripts/live-rehearsal.ts still reads this name).
    awaitingNextGame: st.awaitingNext === true,
    link: `/${st.code}`,
    serverNow,
    puzzle,
    phase: st.phase,
    step: st.step,
    r: st.r,
    paused: st.paused,
    pauseRequested: st.pauseRequested,
    chatOn: st.chatOn,
    timer,
    players,
    groups,
    answeredTotal,
    expectedTotal,
    top10,
    podium,
    closing: st.phase === 'final',
    exampleGroup: (grp[0] as number) ?? 0,
  };
}
