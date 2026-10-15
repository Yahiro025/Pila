import type {
  Backend,
  Clock,
  Driver,
  Engine,
  EngineCtx,
  EngineDeps,
  HostSender,
  PullResult,
} from '../contracts';
import type { ActionRow, HostState, Slot } from '../types';
import { MIN_PLAYERS, PACE, T } from '../protocol';
import { canSend } from '../chat-rules';
import { assignGroups, pickFairRound } from '../groups';
import type { Rng } from '../rng';
import { roundDriver } from './round';
import { puzzleDriver } from './puzzle';
import { finalDriver } from './final';
import { initialState, serializeState, restoreState } from './state';
import { buildSync, buildView } from './sync';

export { initialState, serializeState, restoreState, buildSync, buildView };
export type { EngineCtx };

export interface Drivers {
  round: Driver;
  puzzle: Driver;
  final: Driver;
}

export function defaultDrivers(): Drivers {
  return { round: roundDriver, puzzle: puzzleDriver, final: finalDriver };
}

function cloneState(st: HostState): HostState {
  return JSON.parse(JSON.stringify(st)) as HostState;
}

export function createEngine(deps: EngineDeps, restored?: HostState, drivers?: Drivers): Engine {
  const d: Drivers = drivers ?? defaultDrivers();
  let st: HostState;
  if (restored !== undefined) {
    st = cloneState(restored);
    st.code = deps.code;
    st.hostKey = deps.hostKey;
    st.speed = deps.speed;
    // Migration: a room saved before the break flag was renamed carries only `awaitingNextGame`.
    // Without this the restored engine would run its result step again and hold the break twice.
    if ((restored as unknown as Record<string, unknown>)['awaitingNextGame'] === true) st.awaitingNext = true;
  } else {
    st = initialState(deps.code, deps.hostKey, deps.speed);
  }

  const clock: Clock = deps.clock;
  const send: HostSender = deps.send;
  const rng: Rng = deps.rng;
  const backend: Backend = deps.backend;

  const subs = new Set<() => void>();
  let saveSeq = 0;
  let saveChain: Promise<void> = Promise.resolve();
  let needsRestore = restored !== undefined;
  let pendingPhaseEnter: { phase: 'puzzle' | 'final'; step: string } | null = null;
  // The break (gate): the round phase finished and the host has not started the puzzle phase yet.
  // Non-persisted, like pendingPhaseEnter: a refresh re-arms it from `st.awaitingNext` in tick().
  let puzzlePending = false;
  let pausedAt: number | null = restored?.paused === true ? clock.now() : null;
  let starting = false;
  const chatSeen = st.chatSeen ?? { self: {}, group: {} };
  st.chatSeen = chatSeen;

  function notify(): void {
    for (const fn of [...subs]) {
      try {
        fn();
      } catch {
        // ignore subscriber errors
      }
    }
  }

  function enqueueSave(seq: number, snap: HostState): void {
    saveChain = saveChain.then(async () => {
      if (seq < saveSeq) return;
      try {
        await backend.hostSave(deps.code, deps.hostKey, snap);
      } catch (e) {
        console.warn(e);
      }
    });
  }

  function changed(): void {
    notify();
    saveSeq += 1;
    const seq = saveSeq;
    const snap = cloneState(st);
    enqueueSave(seq, snap);
  }

  async function persist(): Promise<void> {
    saveSeq += 1;
    const seq = saveSeq;
    const snap = cloneState(st);
    enqueueSave(seq, snap);
    await saveChain;
  }

  function slotOf(pid: string): Slot | undefined {
    for (const p of st.players) {
      if (p.pid === pid) return p.slot;
    }
    return undefined;
  }

  function pidOf(slot: Slot): string | undefined {
    for (const p of st.players) {
      if (p.slot === slot) return p.pid;
    }
    return undefined;
  }

  async function critical<T>(fn: () => Promise<T>, fallback: () => T): Promise<T> {
    let attempts = 0;
    for (;;) {
      try {
        return await fn();
      } catch (e) {
        attempts += 1;
        if (attempts > 3) {
          console.warn(e);
          return fallback();
        }
        await clock.sleep(500);
      }
    }
  }

  const ctx: EngineCtx = {
    st,
    clock,
    send,
    rng,
    speed: deps.speed,
    changed,
    persist,
    slotOf,
    pidOf,
    critical,
  };

  function keepCtxFresh(): void {
    ctx.st = st;
  }

  function activeDriver(): Driver | null {
    if (st.phase === 'round') return d.round;
    if (st.phase === 'puzzle') return d.puzzle;
    if (st.phase === 'final') return d.final;
    return null;
  }

  function updateAudience(): void {
    if (st.groups.length === 0) return;
    send.setAudience({
      players: st.players.length,
      groupSizes: st.groups.map((g) => g.members.length),
    });
  }

  function markPaused(): void {
    st.paused = true;
    pausedAt = clock.now();
    changed();
  }

  function onActions(rows: ActionRow[], players: PullResult['players']): void {
    keepCtxFresh();
    let added = false;
    for (const p of players) {
      let found = false;
      for (const q of st.players) {
        if (q.pid === p.pid) {
          found = true;
          break;
        }
      }
      if (!found) {
        st.players.push({ pid: p.pid, slot: p.slot, nick: p.nick });
        added = true;
      }
    }
    if (added) updateAudience();
    const sorted = rows.slice().sort((a, b) => a.id - b.id);
    for (const row of sorted) {
      if (st.recentIds.includes(row.id)) continue;
      st.recentIds.push(row.id);
      if (st.recentIds.length > 300) {
        st.recentIds.splice(0, st.recentIds.length - 300);
      }
      if (row.id > st.lastActionId) st.lastActionId = row.id;
      const slot = slotOf(row.pid);
      if (slot === undefined) continue;
      if (row.kind === 'chat') {
        if (row.payload.kind !== 'chat' || typeof row.payload.text !== 'string') continue;
        const live = (st.phase === 'round' && st.step === 'accuse') || (st.phase === 'puzzle' && st.step === 'answer');
        if (!live) continue;
        const g = st.groups.findIndex((group) => group.members.includes(slot));
        if (g < 0) continue;
        const openAt = st.phase === 'round' ? st.accuseOpenAt : st.answerOpenAt;
        if (!Number.isFinite(row.created_at) || row.created_at < openAt || row.created_at >= st.deadline - PACE.CHAT_CLOSE_LEAD_MS) continue;
        const key = `${st.phase}:${st.r}:${g}`;
        const now = clock.now();
        const allowed = canSend({ live, hostOn: st.chatOn, text: row.payload.text, now,
          lastSelf: chatSeen.self[row.pid] ?? Number.NEGATIVE_INFINITY,
          lastGroup: chatSeen.group[key] ?? Number.NEGATIVE_INFINITY,
          openAt, closesAt: st.deadline, g });
        if (!allowed.ok) continue;
        chatSeen.self[row.pid] = now;
        chatSeen.group[key] = now;
        void send.group(g, 'chat', { slot, text: allowed.text, id: row.id }).catch((error: unknown) => { console.warn(error); });
        continue;
      }
      if (row.kind === 'hello') {
        if (st.phase === 'lobby') continue;
        const now = clock.now();
        const last = st.helloSeen[row.pid] ?? -1000000;
        if (now - last < 1000) continue;
        st.helloSeen[row.pid] = now;
        const pid = row.pid;
        void send.priv(pid, 'sync', () => buildSync(st, slot, clock.now())).catch((e: unknown) => {
          console.warn(e);
        });
        continue;
      }
      const drv = activeDriver();
      if (drv === null) continue;
      keepCtxFresh();
      drv.onAction(ctx, row);
    }
    keepCtxFresh();
    if (added || rows.length > 0) changed();
  }

  function pullAfter(): number {
    return Math.max(0, st.lastActionId - PACE.PULL_OVERLAP);
  }

  async function startGame(): Promise<void> {
    if (starting) return;
    starting = true;
    try {
      await openGame();
    } finally {
      starting = false;
    }
  }

  async function openGame(): Promise<void> {
    keepCtxFresh();
    if (st.players.length < MIN_PLAYERS) throw new Error('not enough players');
    await backend.closeLobby(deps.code, deps.hostKey);
    const slots = st.players.map((p) => p.slot);
    const { grp, members } = assignGroups(slots);
    void grp;
    const fair = pickFairRound(rng);
    st.fairRound = fair;
    st.used = [];
    st.groups = members.map((m, g) => ({
      g,
      members: m.slice(),
      sumingit: -1,
      order: [],
      after: [],
      cutAt: null,
      cutTime: null,
      accuse: {},
    }));
    const n = st.players.length;
    st.score = new Array<number>(n).fill(0);
    st.prevRank = [];
    st.puzzles = [];
    st.drawnRound = -1;
    st.drawnPuzzles = false;
    st.sentStart = false;
    st.pzAnswers = {};
    st.pzAt = {};
    updateAudience();
    const maxSlot = slots.reduce((a, b) => (a > b ? a : b), 0);
    const nicks: string[] = new Array<string>(maxSlot + 1).fill('');
    // -1 = in no group. Every player here is in a group, but a slot that is not must never be read
    // as group 0 by a phone (a join that commits after this pull gets group data only from `sync`).
    const grpArr: number[] = new Array<number>(maxSlot + 1).fill(-1);
    for (const p of st.players) {
      nicks[p.slot] = p.nick;
    }
    for (const g of st.groups) {
      for (const s of g.members) {
        grpArr[s] = g.g;
      }
    }
    for (const p of st.players) {
      const gg = grpArr[p.slot] as number;
      // D43: a rejected `you` must not abort the whole start (the player recovers via `hello`/`sync`).
      await send.priv(p.pid, 'you', { slot: p.slot, g: gg }).catch((e: unknown) => {
        console.warn(e);
      });
    }
    await critical(() => send.room('start', { nicks, grp: grpArr }), () => clock.now());
    await clock.sleep(T.START_WAIT_MS);
    st.phase = 'round';
    st.r = 0;
    st.step = 'role';
    st.sentStart = false;
    keepCtxFresh();
    await d.round.enter(ctx, 'role');
    keepCtxFresh();
  }

  async function tick(): Promise<void> {
    // The host polling loop runs while startGame awaits network sends. Those opening sends
    // own the first round until its deadline and every group's order have been installed.
    if (starting) return;
    keepCtxFresh();
    if (st.paused) return;
    if (needsRestore) {
      needsRestore = false;
      // [RF3] A host refresh during the break restores phase='round', step='result',
      // awaitingNext=true, paused=true. Re-arm the pending puzzle phase so the host's button still
      // starts it; step 'result' with sentStart === true re-sends nothing (nothing is redrawn or
      // scored twice).
      if (st.awaitingNext === true) puzzlePending = true;
      if (st.phase !== 'lobby') {
        const drv0 = activeDriver();
        if (drv0 !== null) {
          if (st.step === 'result' && st.sentStart === true) {
            // scored result already sent: nothing to resend
          } else {
            await drv0.enter(ctx, st.step, { restore: true });
          }
          keepCtxFresh();
          if (st.pauseRequested) {
            markPaused();
            return;
          }
        }
      }
    }
    // The break is over (resume() cleared `awaitingNext`): start the puzzle phase exactly as the
    // auto-advance used to, one tick after the host's action.
    if (puzzlePending && st.awaitingNext !== true) {
      puzzlePending = false;
      st.phase = 'puzzle';
      st.r = 0;
      st.step = 'watch';
      st.sentStart = false;
      keepCtxFresh();
      await d.puzzle.enter(ctx, 'watch');
      keepCtxFresh();
    }
    if (pendingPhaseEnter !== null && !st.paused) {
      const p = pendingPhaseEnter;
      pendingPhaseEnter = null;
      if (p.phase === 'puzzle') {
        st.phase = 'puzzle';
        st.r = 0;
        st.step = p.step;
        st.sentStart = false;
        keepCtxFresh();
        await d.puzzle.enter(ctx, p.step);
      } else {
        st.phase = 'final';
        st.step = p.step;
        st.sentStart = false;
        keepCtxFresh();
        await d.final.enter(ctx, p.step);
      }
      keepCtxFresh();
    }
    let n = 0;
    for (;;) {
      if (st.paused) return;
      const drv = activeDriver();
      if (drv === null) return;
      const needsFinalPull =
        (st.phase === 'round' && st.step === 'accuse') ||
        (st.phase === 'puzzle' && st.step === 'answer');
      if (needsFinalPull && st.deadline > 0 && clock.now() >= st.deadline) {
        try {
          const pull = await backend.hostPull(deps.code, deps.hostKey, pullAfter());
          onActions(pull.actions, pull.players);
        } catch (e) {
          console.warn(e);
          return;
        }
      }
      keepCtxFresh();
      const res = await drv.tick(ctx);
      keepCtxFresh();
      if (res === 'advanced') {
        n += 1;
        if (st.pauseRequested) {
          markPaused();
          return;
        }
        if (n >= 50) return;
        continue;
      }
      if (res === 'done') {
        if (st.phase === 'round') {
          // The break: the round phase is over and the host starts the puzzle phase himself.
          st.awaitingNext = true;
          puzzlePending = true;
          st.pauseRequested = false;
          markPaused();
          await persist();
          await critical(() => send.room('game_break', { next: 'puzzle' }), () => clock.now());
          return;
        }
        if (st.phase === 'puzzle') {
          if (st.pauseRequested) {
            pendingPhaseEnter = { phase: 'final', step: 'result' };
            st.phase = 'final';
            st.step = 'result';
            st.sentStart = false;
            markPaused();
            return;
          }
          st.phase = 'final';
          st.step = 'result';
          st.sentStart = false;
          keepCtxFresh();
          await d.final.enter(ctx, 'result');
          keepCtxFresh();
          return;
        }
        return;
      }
      return;
    }
  }

  function pause(): void {
    st.pauseRequested = true;
    changed();
  }

  function resume(): void {
    if (st.awaitingNext === true) {
      // The host's "Simulan ang susunod na laro" at the break. The phase entry itself stays on the
      // next tick (the host loop runs every T.TICK_MS), so a refresh cannot double-enter it and
      // resume() stays synchronous.
      st.awaitingNext = false;
      puzzlePending = true;
    }
    if (st.paused && pausedAt !== null) {
      const elapsed = Math.max(0, clock.now() - pausedAt);
      if (elapsed > 0) {
        st.deadline += elapsed;
        if (st.stepStart > 0) st.stepStart += elapsed;
        if (st.galawStart > 0) st.galawStart += elapsed;
        if (st.accuseOpenAt > 0) st.accuseOpenAt += elapsed;
        if (st.answerOpenAt > 0) st.answerOpenAt += elapsed;
      }
    }
    pausedAt = null;
    st.pauseRequested = false;
    st.paused = false;
    changed();
  }

  function skip(): void {
    if (st.awaitingNext === true) return;
    keepCtxFresh();
    const drv = activeDriver();
    if (drv !== null) drv.skip(ctx);
  }

  function setChat(on: boolean): void {
    st.chatOn = on;
    changed();
    void critical(() => send.room('chat_toggle', { on }), () => clock.now());
  }

  function getView(): ReturnType<Engine['getView']> {
    return buildView(st, clock.now());
  }

  function getState(): HostState {
    return st;
  }

  function subscribe(fn: () => void): () => void {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  }

  return {
    onActions,
    pullAfter,
    tick,
    startGame,
    pause,
    resume,
    skip,
    setChat,
    getView,
    getState,
    subscribe,
  };
}
