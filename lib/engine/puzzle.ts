import { genPuzzles } from '../puzzle';
import { scorePuzzle } from '../score';
import { rankMoves, rankSlots, topN } from '../rank';
import { T } from '../protocol';
import type { PuzzleResultPayload } from '../protocol';
import type { Driver, EngineCtx } from '../contracts';
import type { Op, Slot } from '../types';

const OPS_LEN = [1, 3, 5];

function opsLenFor(r: number): number {
  const v = OPS_LEN[r];
  return v === undefined ? 1 : v;
}

function cloneOp(o: Op): Op {
  if (o.op === 'deq') return { op: 'deq' };
  return { op: 'enq', x: o.x };
}

function ensureScoreSize(st: EngineCtx['st'], need: number): void {
  while (st.score.length < need) st.score.push(0);
}

/** A rejected non-critical send must never corrupt the step clock (D43): it only warns. */
function warnOnly(e: unknown): void {
  console.warn(e);
}

async function enterWatch(ctx: EngineCtx, restore: boolean): Promise<void> {
  const st = ctx.st;
  if (restore && st.sentStart) return;
  if (!st.drawnPuzzles) {
    const allSlots = st.players.map((p) => p.slot).sort((a, b) => a - b);
    st.puzzles = st.groups.map((g) => {
      const members = g.members.slice();
      const inGroup = new Set<Slot>(members);
      const outsiders = allSlots.filter((s) => !inGroup.has(s));
      return genPuzzles({ group: members, outsiders, rng: ctx.rng });
    });
    st.drawnPuzzles = true;
    await ctx.persist();
  }
  st.phase = 'puzzle';
  st.step = 'watch';
  st.pzAnswers = {};
  st.pzAt = {};
  const opsLen = opsLenFor(st.r);
  const dur = ctx.clock.scale(T.PUZ_WATCH_MS + T.PUZ_STEP_MS * opsLen + T.PUZ_ANSWER_MS);
  const wans = ctx.clock.scale(T.PUZ_ANSWER_MS);
  const p = st.r;
  const t0 = await ctx.critical(
    () => ctx.send.room('puzzle_start', () => ({ p, t0: ctx.clock.now(), dur, wans })),
    () => ctx.clock.now(),
  );
  // D43: the step clock comes from the critical send's own values; the group sends below can reject.
  st.stepStart = t0;
  st.answerOpenAt = t0 + dur - wans;
  st.deadline = st.answerOpenAt;
  for (let g = 0; g < st.groups.length; g++) {
    const pz = st.puzzles[g]?.[st.r];
    if (pz === undefined) continue;
    await ctx.send
      .group(g, 'puzzle', {
        p: st.r,
        names: pz.names.slice(),
        ops: pz.ops.map(cloneOp),
        ask: pz.ask,
        opts: pz.opts.map((o) => o.slice()),
      })
      .catch(warnOnly);
  }
  st.sentStart = true;
  ctx.changed();
}

async function enterAnswer(ctx: EngineCtx, restore: boolean): Promise<void> {
  const st = ctx.st;
  if (restore && st.sentStart) return;
  st.phase = 'puzzle';
  st.step = 'answer';
  st.stepStart = st.answerOpenAt;
  st.deadline = st.answerOpenAt + ctx.clock.scale(T.PUZ_ANSWER_MS);
  st.sentStart = true;
  ctx.changed();
}

async function enterResult(ctx: EngineCtx, restore: boolean): Promise<void> {
  const st = ctx.st;
  if (restore && st.sentStart) return;
  st.phase = 'puzzle';
  st.step = 'result';
  const lr = st.lastResult;
  if (lr !== null && 'ans' in lr && (lr as PuzzleResultPayload).p === st.r) {
    const payload = lr as PuzzleResultPayload;
    await ctx.persist();
    const sentAt = await ctx.critical(() => ctx.send.room('puzzle_result', payload), () => ctx.clock.now());
    st.stepStart = sentAt;
    st.deadline = sentAt + ctx.clock.scale(T.PUZ_RESULT_MS);
    st.sentStart = true;
    ctx.changed();
    return;
  }
  const maxSlot = st.groups.reduce((m, g) => g.members.reduce((a, s) => Math.max(a, s), m), st.score.length - 1);
  ensureScoreSize(st, maxSlot + 1);
  const n = st.score.length;
  const dArr: number[] = new Array<number>(n).fill(0);
  const ans: number[] = [];
  for (let g = 0; g < st.groups.length; g++) {
    const grp = st.groups[g];
    if (grp === undefined) continue;
    const pz = st.puzzles[g]?.[st.r];
    const right = pz === undefined ? 0 : pz.right;
    ans[g] = right;
    const picks: Record<Slot, number | undefined> = {};
    for (const m of grp.members) {
      const v = st.pzAnswers[m];
      if (v !== undefined) picks[m] = v;
    }
    const deltas = scorePuzzle(grp.members, right, picks);
    for (const m of grp.members) {
      const dv = deltas[m] ?? 0;
      dArr[m] = dv;
      st.score[m] = (st.score[m] ?? 0) + dv;
    }
  }
  const ranked = rankSlots(st.score);
  const rk = ranked.rk;
  const mv = rankMoves(st.prevRank, rk);
  st.prevRank = rk.slice();
  const payload: PuzzleResultPayload = {
    p: st.r,
    ans,
    d: dArr,
    top: topN(st.score, 10),
    rk: rk.slice(),
    mv: mv.slice(),
    tot: st.score.slice(),
  };
  st.lastResult = payload;
  await ctx.persist();
  const sentAt = await ctx.critical(() => ctx.send.room('puzzle_result', payload), () => ctx.clock.now());
  st.stepStart = sentAt;
  st.deadline = sentAt + ctx.clock.scale(T.PUZ_RESULT_MS);
  st.sentStart = true;
  ctx.changed();
}

function onAnswer(ctx: EngineCtx, row: { pid: string; kind: string; payload: unknown; created_at: number }): void {
  const st = ctx.st;
  if (st.step !== 'answer') return;
  if (row.kind !== 'answer') return;
  if (row.payload === null || typeof row.payload !== 'object') return;
  const payload = row.payload as { kind?: unknown; p?: unknown; pick?: unknown };
  if (payload.kind !== 'answer') return;
  if (payload.p !== st.r) return;
  const pick = payload.pick;
  if (typeof pick !== 'number' || !Number.isInteger(pick) || pick < 0 || pick > 3) return;
  const slot = ctx.slotOf(row.pid);
  if (slot === undefined) return;
  if (typeof row.created_at !== 'number' || !Number.isFinite(row.created_at)) return;
  if (row.created_at < st.answerOpenAt || row.created_at > st.deadline) return;
  const cur = st.pzAnswers[slot];
  if (cur === undefined) {
    st.pzAnswers[slot] = pick;
    st.pzAt[slot] = row.created_at;
    return;
  }
  const curAt = st.pzAt[slot];
  if (curAt !== undefined && row.created_at < curAt) {
    st.pzAnswers[slot] = pick;
    st.pzAt[slot] = row.created_at;
  }
}

export const puzzleDriver: Driver = {
  async enter(ctx: EngineCtx, step: string, opts?: { restore?: boolean }): Promise<void> {
    const restore = opts?.restore ?? false;
    if (step === 'watch') {
      await enterWatch(ctx, restore);
      return;
    }
    if (step === 'answer') {
      await enterAnswer(ctx, restore);
      return;
    }
    if (step === 'result') {
      await enterResult(ctx, restore);
    }
  },
  onAction(ctx: EngineCtx, row): void {
    onAnswer(ctx, row);
  },
  async tick(ctx: EngineCtx): Promise<'idle' | 'advanced' | 'done'> {
    const st = ctx.st;
    const now = ctx.clock.now();
    if (st.step === 'watch') {
      if (now >= st.deadline) {
        st.sentStart = false;
        await enterAnswer(ctx, false);
        return 'advanced';
      }
      return 'idle';
    }
    if (st.step === 'answer') {
      const allAnswered = st.players.length > 0 && st.players.every((p) => st.pzAnswers[p.slot] !== undefined);
      if (now >= st.deadline || allAnswered) {
        st.sentStart = false;
        await enterResult(ctx, false);
        return 'advanced';
      }
      return 'idle';
    }
    if (st.step === 'result') {
      if (now >= st.deadline) {
        if (st.r >= 2) return 'done';
        st.r += 1;
        st.sentStart = false;
        await enterWatch(ctx, false);
        return 'advanced';
      }
      return 'idle';
    }
    return 'idle';
  },
  skip(ctx: EngineCtx): void {
    ctx.st.deadline = ctx.clock.now();
  },
};
