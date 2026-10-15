import type { ActionRow, HostState, Role, Slot } from '../types';
import type { Driver, EngineCtx } from '../contracts';
import type { ResultPayload } from '../protocol';
import { T } from '../protocol';
import { drawRound } from '../groups';
import { scoreRound } from '../score';
import { rankMoves, rankSlots, topN } from '../rank';

function findGroup(st: HostState, slot: Slot): number {
  for (let g = 0; g < st.groups.length; g++) {
    if (st.groups[g]!.members.includes(slot)) return g;
  }
  return -1;
}

function allInspectorsAnswered(st: HostState): boolean {
  for (const g of st.groups) {
    const insps = g.sumingit === -1 ? g.members : g.members.filter((m) => m !== g.sumingit);
    for (const slot of insps) {
      if (g.accuse[slot] === undefined) return false;
    }
  }
  return true;
}

function everyGroupFinished(st: HostState, now: number, scale: (ms: number) => number): boolean {
  if (st.r === st.fairRound) return false;
  if (st.groups.length === 0) return false;
  const need = scale(T.CUT_SHOW_MS);
  for (const g of st.groups) {
    if (g.cutTime === null) return false;
    if (now < (g.cutTime as number) + need) return false;
  }
  return true;
}

/** A rejected non-critical send must never corrupt the step clock (D43): it only warns. */
function warnOnly(e: unknown): void {
  console.warn(e);
}

async function sendRoleOpening(ctx: EngineCtx): Promise<void> {
  const st = ctx.st;
  st.step = 'role';
  st.phase = 'round';
  st.sentStart = false;
  for (const p of st.players) {
    const g = findGroup(st, p.slot);
    let role: Role = 'I';
    if (g !== -1) {
      const sum = st.groups[g]!.sumingit;
      if (sum !== -1 && sum === p.slot) role = 'S';
    }
    await ctx.send.priv(p.pid, 'role', { r: st.r, role }).catch(warnOnly);
  }
  const wr = ctx.clock.scale(T.ROLE_MS);
  const wa = ctx.clock.scale(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS);
  const wm = ctx.clock.scale(T.GALAW_MS);
  const wc = ctx.clock.scale(T.ACCUSE_MS);
  const r = st.r;
  const sentAt = await ctx.critical(
    () => ctx.send.room('round_start', () => ({ r, t0: ctx.clock.now(), wr, wa, wm, wc })),
    () => ctx.clock.now(),
  );
  // D43: the step clock comes from the critical send's own values, never from the private/order
  // sends below (those can reject after SEND_RETRIES+1 attempts).
  st.stepStart = sentAt;
  st.deadline = sentAt + wr;
  for (let g = 0; g < st.groups.length; g++) {
    const order = [...st.groups[g]!.order];
    const rr = st.r;
    await ctx.send.group(g, 'order', { r: rr, order }).catch(warnOnly);
  }
  st.sentStart = true;
  ctx.changed();
}

async function sendAccuseOpening(ctx: EngineCtx): Promise<void> {
  const st = ctx.st;
  st.step = 'accuse';
  st.phase = 'round';
  st.sentStart = false;
  const dur = ctx.clock.scale(T.ACCUSE_MS);
  const r = st.r;
  const sentAt = await ctx.critical(
    () => ctx.send.room('accuse_open', () => ({ r, t0: ctx.clock.now(), dur })),
    () => ctx.clock.now(),
  );
  st.accuseOpenAt = sentAt;
  st.accuseDur = dur;
  st.stepStart = sentAt;
  st.deadline = sentAt + dur;
  st.sentStart = true;
  ctx.changed();
}

async function sendResultOpening(ctx: EngineCtx, payload: ResultPayload): Promise<void> {
  const st = ctx.st;
  st.step = 'result';
  st.phase = 'round';
  await ctx.persist();
  const sentAt = await ctx.critical(() => ctx.send.room('result', payload), () => ctx.clock.now());
  st.stepStart = sentAt;
  st.deadline = sentAt + ctx.clock.scale(T.ROUND_RESULT_MS);
  st.sentStart = true;
  ctx.changed();
}

function buildAndStoreResult(st: HostState): ResultPayload {
  const s: number[] = st.groups.map((g) => g.sumingit);
  const deltas: Record<number, number> = {};
  for (const g of st.groups) {
    const d = scoreRound(g);
    for (const k of Object.keys(d)) {
      const slot = Number(k);
      deltas[slot] = d[slot as Slot] as number;
    }
  }
  const n = st.score.length;
  const dArr: number[] = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const v = deltas[i] ?? 0;
    dArr[i] = v;
    st.score[i] = (st.score[i] ?? 0) + v;
  }
  const ranked = rankSlots(st.score);
  const rk = ranked.rk;
  const mv = rankMoves(st.prevRank, rk);
  st.prevRank = [...rk];
  const payload: ResultPayload = {
    r: st.r,
    s,
    d: dArr,
    top: topN(st.score, 10),
    rk: [...rk],
    mv: [...mv],
    tot: [...st.score],
  };
  st.lastResult = payload;
  return payload;
}

export const roundDriver: Driver = {
  async enter(ctx, step, opts): Promise<void> {
    const st = ctx.st;
    const restore = opts?.restore === true;
    if (restore && st.sentStart) return;
    if (step === 'role') {
      if (!restore && st.drawnRound !== st.r) {
        const members = st.groups.map((g) => g.members);
        const fair = st.r === st.fairRound;
        const res = drawRound({ members, fair, used: st.used, rng: ctx.rng });
        for (let g = 0; g < st.groups.length; g++) {
          const grp = st.groups[g]!;
          grp.sumingit = res.sumingit[g] as Slot | -1;
          grp.order = [...(res.order[g] as Slot[])];
          grp.after = [...(res.order[g] as Slot[])];
          grp.cutAt = null;
          grp.cutTime = null;
          grp.bluff = false;
          grp.accuse = {};
        }
        st.used = res.used;
        st.drawnRound = st.r;
        await ctx.persist();
      }
      await sendRoleOpening(ctx);
      return;
    }
    if (step === 'memorize') {
      if (restore) return;
      st.step = 'memorize';
      st.phase = 'round';
      st.deadline = st.deadline + ctx.clock.scale(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS);
      st.galawStart = st.deadline;
      st.sentStart = true;
      ctx.changed();
      return;
    }
    if (step === 'galaw') {
      if (restore) return;
      st.step = 'galaw';
      st.phase = 'round';
      st.deadline = st.galawStart + ctx.clock.scale(T.GALAW_MS);
      st.sentStart = true;
      ctx.changed();
      return;
    }
    if (step === 'accuse') {
      if (restore && st.sentStart) return;
      if (restore && !st.sentStart) {
        await sendAccuseOpening(ctx);
        return;
      }
      await sendAccuseOpening(ctx);
      return;
    }
    if (step === 'result') {
      const last = st.lastResult;
      const already = last !== null && 'r' in last && (last as ResultPayload).r === st.r;
      if (already) {
        await sendResultOpening(ctx, last as unknown as ResultPayload);
        return;
      }
      st.step = 'result';
      st.phase = 'round';
      st.sentStart = false;
      const payload = buildAndStoreResult(st);
      await ctx.persist();
      const sentAt = await ctx.critical(() => ctx.send.room('result', payload), () => ctx.clock.now());
      st.stepStart = sentAt;
      st.deadline = sentAt + ctx.clock.scale(T.ROUND_RESULT_MS);
      st.sentStart = true;
      ctx.changed();
      return;
    }
  },

  onAction(ctx, row: ActionRow): void {
    const st = ctx.st;
    const payload = row.payload;
    if (payload === null || typeof payload !== 'object') return;
    const kind = (payload as { kind?: unknown }).kind;
    if (kind !== row.kind) return;
    const slot = ctx.slotOf(row.pid);
    if (slot === undefined) return;
    if (kind === 'cut') {
      const p = payload as unknown as { kind: string; r: unknown; at: unknown };
      if (typeof p.r !== 'number' || p.r !== st.r) return;
      if (st.step !== 'galaw') return;
      if (typeof row.created_at !== 'number' || !Number.isFinite(row.created_at)) return;
      if (row.created_at < st.galawStart || row.created_at > st.deadline) return;
      const g = findGroup(st, slot);
      if (g === -1) return;
      const grp = st.groups[g]!;
      if (grp.sumingit !== slot) return;
      if (grp.cutAt !== null) return;
      // §6 "First action wins": a recorded bluff already used this group's one action.
      if (grp.bluff === true) return;
      if (typeof p.at !== 'number' || !Number.isInteger(p.at)) return;
      const at = p.at as number;
      const idx = grp.order.indexOf(slot);
      if (idx === -1) return;
      if (at < 0 || at >= idx) return;
      const after = [...grp.order];
      after.splice(idx, 1);
      after.splice(at, 0, slot);
      grp.after = after;
      grp.cutAt = at;
      grp.cutTime = ctx.clock.now();
      const rr = st.r;
      const orderCopy = [...after];
      void ctx.send.group(g, 'line', { r: rr, order: orderCopy, at }).catch(warnOnly);
      return;
    }
    if (kind === 'bluff') {
      const p = payload as unknown as { kind: string; r: unknown };
      if (typeof p.r !== 'number' || p.r !== st.r) return;
      if (st.step !== 'galaw') return;
      const g = findGroup(st, slot);
      if (g === -1) return;
      const grp = st.groups[g]!;
      if (grp.sumingit !== slot) return;
      // First action wins: a bluff after the group's cut (or after another bluff) changes nothing.
      // A bluff never sets cutTime, so it can never end galaw early (D14).
      if (grp.cutAt !== null || grp.bluff === true) return;
      grp.bluff = true;
      ctx.changed();
      return;
    }
    if (kind === 'accuse') {
      const p = payload as unknown as { kind: string; r: unknown; pick: unknown };
      if (typeof p.r !== 'number' || p.r !== st.r) return;
      if (st.step !== 'accuse') return;
      if (typeof row.created_at !== 'number' || !Number.isFinite(row.created_at)) return;
      const g = findGroup(st, slot);
      if (g === -1) return;
      const grp = st.groups[g]!;
      if (grp.sumingit === slot) return;
      if (typeof p.pick !== 'number' || !Number.isInteger(p.pick)) return;
      const pick = p.pick as number;
      if (pick !== -1) {
        if (!grp.members.includes(pick as Slot)) return;
        if (pick === slot) return;
      }
      if (row.created_at > st.accuseOpenAt + st.accuseDur) return;
      const t = Math.max(0, row.created_at - st.accuseOpenAt);
      const existing = grp.accuse[slot];
      if (existing !== undefined) {
        const prev = existing.at ?? Number.NEGATIVE_INFINITY;
        if (!(row.created_at > prev)) return;
      }
      grp.accuse[slot] = { pick: pick as Slot | -1, t, at: row.created_at };
      return;
    }
  },

  async tick(ctx): Promise<'idle' | 'advanced' | 'done'> {
    const st = ctx.st;
    const now = ctx.clock.now();
    if (st.step === 'role' || st.step === 'memorize') {
      if (now >= st.deadline) {
        const next = st.step === 'role' ? 'memorize' : 'galaw';
        st.sentStart = false;
        await roundDriver.enter(ctx, next);
        return 'advanced';
      }
      return 'idle';
    }
    if (st.step === 'galaw') {
      const early = everyGroupFinished(st, now, (ms) => ctx.clock.scale(ms));
      if (now >= st.deadline || early) {
        st.sentStart = false;
        await roundDriver.enter(ctx, 'accuse');
        return 'advanced';
      }
      return 'idle';
    }
    if (st.step === 'accuse') {
      if (now >= st.deadline || allInspectorsAnswered(st)) {
        st.sentStart = false;
        await roundDriver.enter(ctx, 'result');
        return 'advanced';
      }
      return 'idle';
    }
    if (st.step === 'result') {
      if (now >= st.deadline) {
        if (st.r >= 2) return 'done';
        st.r += 1;
        st.sentStart = false;
        await roundDriver.enter(ctx, 'role');
        return 'advanced';
      }
      return 'idle';
    }
    return 'idle';
  },

  skip(ctx): void {
    const st = ctx.st;
    st.deadline = ctx.clock.now();
  },
};
