// Task 2.4 — full-game simulation harness (test-first, written from the spec).
// Spec §§5, 6, 9, 12; consumes ONLY the public engine surface
// (createEngine / serializeState / restoreState) plus the fakes, SendQueue,
// protocol constants, mulberry32 and canSend. Never imports
// lib/engine/round, lib/engine/puzzle or lib/engine/final.
//
// Harness behavior (plan Task 2.4, verbatim): virtual players (one
// PlayerTransport each) join, then behave: on `round_start` compute
// `galawAt = t0 + wr + wa` and, if their role is `S`, `cut` at
// `galawAt + 1..3 s` (30 percent `bluff`); on `accuse_open` accuse a random
// name after 1 to 12 s; on `puzzle` answer a random option after 1 to 12 s;
// with `chat:true` every player chats whenever `canSend` allows (saturated).
// The harness advances `FakeClock` in 50 ms steps, calls `engine.tick()`
// every `T.TICK_MS` and `engine.onActions` from
// `backend.hostPull(engine.pullAfter())` every `PACE.HOST_POLL_MS`.
// A game ends at the `final` event or after 30 simulated minutes (failure).
import { createEngine, restoreState, serializeState } from '../../lib/engine/index';
import type { Engine, PlayerTransport } from '../../lib/contracts';
import type { Action, Slot } from '../../lib/types';
import { FakeClock } from '../fakes/fake-clock';
import { FakeBackend } from '../fakes/fake-backend';
import { FakeNetwork } from '../fakes/fake-network';
import { SendQueue } from '../../lib/send';
import { mulberry32 } from '../../lib/rng';
import { canSend } from '../../lib/chat-rules';
import { PACE, T } from '../../lib/protocol';
import type {
  EvAccuseOpen,
  EvFinal,
  EvOrder,
  EvPuzzleStart,
  EvRole,
  EvRoundStart,
  EvStart,
  EvSync,
  EvYou,
  PuzzleResultPayload,
  ResultPayload,
} from '../../lib/protocol';

export interface GameLog {
  net: FakeNetwork;
  engine: Engine;
  slots: number[];
  pids: string[];
  seen: Map<number, Array<{ at: number; channel: string; event: string; payload: unknown }>>;
  snapshotBytes: number[];
  finalPayload: EvFinal | null;
  simSeconds: number;
  /** Server-ms the engine first reported the break (`awaitingNext`), null if it never did. */
  awaitingNextAt: number | null;
  /** Server-ms the simulated host pressed "Simulan ang susunod na laro", null if it never did. */
  hostResumeAt: number | null;
  results: Array<{ kind: 'result' | 'puzzle_result'; payload: ResultPayload | PuzzleResultPayload }>;
}

export interface RunGameOptions {
  n: number;
  seed: number;
  speed?: number;
  chat?: boolean;
  restoreAt?: number[];
  dropPids?: number[];
  hostBlackouts?: number;
  dropDeliveries?: Array<{ slot: number; event: string }>;
  lateGroupJoinSlots?: number[];
  commitJitter?: boolean;
}

const STEP_MS = 50;
const MAX_MS = 30 * 60 * 1000;
const QUIET_MS = 1500;
const BLACKOUT_MS = 8000;

function obj(p: unknown): Record<string, unknown> | null {
  return typeof p === 'object' && p !== null ? (p as Record<string, unknown>) : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

interface Vp {
  idx: number;
  pid: string;
  slot: number;
  g: number;
  lid: string;
  transport: PlayerTransport;
  dropped: boolean;
  lateGrp: boolean;
  grpJoined: boolean;
  needOrder: boolean;
  lastHello: number;
  roles: Map<number, 'I' | 'S'>;
  orders: Map<number, number[]>;
  curRound: number;
  win: { openAt: number; closesAt: number } | null;
  chatOn: boolean;
  lastSelf: number;
  lastGrp: number;
  chatN: number;
}

interface Pending {
  due: number;
  fn: () => void;
}

interface Submission {
  slot: number;
  kind: 'accuse' | 'answer';
  r: number;
  p: number;
  at: number;
}

interface SyncWatch {
  slot: number;
  helloAt: number;
  helloTriple: string;
  deadline: number;
  done: boolean;
}

// Virtual-phone step derived from payload fields only (mirrors stepAt
// semantics without importing lib/player-state, which is outside this
// task's Consumes list).
class PhoneTracker {
  phase: 'lobby' | 'round' | 'puzzle' | 'final' = 'lobby';
  round: { r: number; t0: number; wr: number; wa: number } | null = null;
  accuse: { r: number } | null = null;
  roundRes: number | null = null;
  puzzle: { p: number; t0: number; dur: number; wans: number } | null = null;
  puzzleRes: number | null = null;
  lastTransitionAt = 0;
  private consumed = 0;

  ingest(events: Array<{ event: string; payload: unknown; at: number }>): void {
    for (let i = this.consumed; i < events.length; i++) {
      const e = events[i];
      if (e === undefined) continue;
      const p = obj(e.payload);
      if (p === null) continue;
      if (e.event === 'round_start') {
        const r = num(p['r']);
        const t0 = num(p['t0']);
        const wr = num(p['wr']);
        const wa = num(p['wa']);
        if (r !== null && t0 !== null && wr !== null && wa !== null) {
          this.phase = 'round';
          this.round = { r, t0, wr, wa };
          this.accuse = null;
          this.roundRes = null;
          this.lastTransitionAt = e.at;
        }
      } else if (e.event === 'accuse_open') {
        const r = num(p['r']);
        if (r !== null) {
          this.accuse = { r };
          this.lastTransitionAt = e.at;
        }
      } else if (e.event === 'result') {
        const r = num(p['r']);
        if (r !== null) {
          this.roundRes = r;
          this.lastTransitionAt = e.at;
        }
      } else if (e.event === 'puzzle_start') {
        const pp = num(p['p']);
        const t0 = num(p['t0']);
        const dur = num(p['dur']);
        const wans = num(p['wans']);
        if (pp !== null && t0 !== null && dur !== null && wans !== null) {
          this.phase = 'puzzle';
          this.puzzle = { p: pp, t0, dur, wans };
          this.puzzleRes = null;
          this.lastTransitionAt = e.at;
        }
      } else if (e.event === 'puzzle_result') {
        const pp = num(p['p']);
        if (pp !== null) {
          this.puzzleRes = pp;
          this.lastTransitionAt = e.at;
        }
      } else if (e.event === 'final') {
        this.phase = 'final';
        this.lastTransitionAt = e.at;
      }
    }
    this.consumed = events.length;
  }

  step(now: number): { phase: string; step: string; idx: number } {
    if (this.phase === 'final') return { phase: 'final', step: 'result', idx: -1 };
    if (this.phase === 'puzzle' && this.puzzle !== null) {
      if (this.puzzleRes === this.puzzle.p) return { phase: 'puzzle', step: 'result', idx: this.puzzle.p };
      if (now < this.puzzle.t0 + this.puzzle.dur - this.puzzle.wans) {
        return { phase: 'puzzle', step: 'watch', idx: this.puzzle.p };
      }
      return { phase: 'puzzle', step: 'answer', idx: this.puzzle.p };
    }
    if (this.phase === 'round' && this.round !== null) {
      if (this.accuse !== null && this.accuse.r === this.round.r) {
        if (this.roundRes === this.round.r) return { phase: 'round', step: 'result', idx: this.round.r };
        return { phase: 'round', step: 'accuse', idx: this.round.r };
      }
      if (this.roundRes === this.round.r) return { phase: 'round', step: 'result', idx: this.round.r };
      if (now - this.round.t0 < this.round.wr) return { phase: 'round', step: 'role', idx: this.round.r };
      if (now - this.round.t0 < this.round.wr + this.round.wa) {
        return { phase: 'round', step: 'memorize', idx: this.round.r };
      }
      return { phase: 'round', step: 'galaw', idx: this.round.r };
    }
    return { phase: 'lobby', step: 'wait', idx: -1 };
  }

  // Instants where a time-derived boundary sits within one tick: the engine
  // and the phone may legitimately disagree about which side they are on.
  nearBoundary(now: number): boolean {
    if (this.phase === 'round' && this.round !== null && this.accuse === null) {
      if (Math.abs(now - (this.round.t0 + this.round.wr)) <= T.TICK_MS) return true;
      if (Math.abs(now - (this.round.t0 + this.round.wr + this.round.wa)) <= T.TICK_MS) return true;
    }
    if (this.phase === 'puzzle' && this.puzzle !== null && this.puzzleRes === null) {
      if (Math.abs(now - (this.puzzle.t0 + this.puzzle.dur - this.puzzle.wans)) <= T.TICK_MS) return true;
    }
    return false;
  }
}

export async function runGame(o: RunGameOptions): Promise<GameLog> {
  const n = o.n;
  const seed = o.seed;
  const speed = o.speed ?? 1;
  const wantChat = o.chat ?? false;
  const dropSlots = new Set<number>(o.dropPids ?? []);
  const lateSlots = new Set<number>(o.lateGroupJoinSlots ?? []);

  const clock = new FakeClock(1_000_000, speed);
  const backend = new FakeBackend(
    clock,
    o.commitJitter === true ? { commitDelayMs: (id: number) => (id % 3 === 0 ? 1500 : 0) } : undefined,
  );
  const { code, hostKey } = await backend.createRoom();
  const net = new FakeNetwork(clock);
  const queue = new SendQueue(net.hostTransport(), clock);
  const rng = mulberry32(seed);
  const deps = { backend, send: queue, clock, rng, code, hostKey, speed };

  let engine: Engine = createEngine(deps);
  const snapshotBytes: number[] = [];
  const snap = (): void => {
    snapshotBytes.push(serializeState(engine.getState()).length);
  };

  // restoreAt t<=0: lobby restore before start (D39: same room, no redraw).
  const restores = [...(o.restoreAt ?? [])].sort((a, b) => a - b);
  if (restores.length > 0 && (restores[0] as number) <= 0) {
    const json = serializeState(engine.getState());
    snapshotBytes.push(json.length);
    engine = createEngine(deps, restoreState(json));
  }
  const midRestores = restores.filter((t) => t > 0).map((t) => t * 1000);
  let restoreIdx = 0;

  const seen = new Map<number, Array<{ at: number; channel: string; event: string; payload: unknown }>>();
  const pending: Pending[] = [];
  const submissions: Submission[] = [];
  const watches: SyncWatch[] = [];
  let submitErr: unknown = null;
  const after = (ms: number, fn: () => void): void => {
    pending.push({ due: clock.now() + ms, fn });
  };
  const submit = (pid: string, slot: number, action: Action, sub: Omit<Submission, 'at'> | null): void => {
    const at = clock.now();
    if (sub !== null) submissions.push({ ...sub, at });
    backend.submitAction(pid, action).then(
      () => undefined,
      (e: unknown) => {
        submitErr = e;
      },
    );
  };

  const vps: Vp[] = [];
  const bySlot = new Map<number, Vp>();
  let nicks: string[] = [];
  let grpOf: number[] = [];
  let finalPayload: EvFinal | null = null;
  let lastRoundStart = -1;

  const fireDue = (): void => {
    const now = clock.now();
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i];
      if (p !== undefined && p.due <= now) {
        pending.splice(i, 1);
        p.fn();
      }
    }
  };

  const joinGrp = (vp: Vp): void => {
    if (vp.grpJoined || vp.g < 0) return;
    vp.grpJoined = true;
    const ch = `grp-${code}-${vp.g}`;
    void vp.transport.joinGroup(code, vp.g, (ev, payload) => onEvent(vp, ch, ev, payload));
    // D22: after the grp join, hello when the current round's order is missing.
    void backend
      .submitAction(vp.pid, { kind: 'hello' })
      .then(
        () => undefined,
        (e: unknown) => {
          submitErr = e;
        },
      );
    vp.lastHello = clock.now();
    if (lastRoundStart >= 0 && !vp.orders.has(lastRoundStart)) vp.needOrder = true;
  };

  const applySync = (vp: Vp, s: EvSync): void => {
    if (typeof s.g === 'number' && s.g >= 0) vp.g = s.g;
    if (s.phase === 'round' && (s.role === 'I' || s.role === 'S')) vp.roles.set(s.r, s.role);
    if (Array.isArray(s.order) && s.order.length > 0) {
      vp.orders.set(s.r, [...s.order]);
      if (s.r === lastRoundStart) vp.needOrder = false;
    }
    if (s.phase === 'round') vp.curRound = s.r;
    if (s.step === 'accuse' && typeof s.t0 === 'number' && typeof s.dur === 'number') {
      vp.win = { openAt: s.t0, closesAt: s.t0 + s.dur };
    } else if (s.step === 'answer' && typeof s.t0 === 'number' && typeof s.dur === 'number') {
      vp.win = { openAt: s.t0, closesAt: s.t0 + s.dur };
    } else if (s.step === 'result') {
      vp.win = null;
    }
    if (Array.isArray(s.nicks) && s.nicks.length > 0) nicks = [...s.nicks];
    if (Array.isArray(s.grp) && s.grp.length > 0) grpOf = [...s.grp];
  };

  const tripleOf = (phase: string, step: string, r: number, p: number): string =>
    `${phase}/${step}/${phase === 'round' ? r : phase === 'puzzle' ? p : 'x'}`;

  const checkSync = (vp: Vp, s: EvSync): void => {
    const st = engine.getState();
    const cur = tripleOf(st.phase, st.step, st.r, st.r);
    const got = tripleOf(s.phase, s.step, s.r, s.p);
    const w = watches.find((x) => x.slot === vp.slot && !x.done);
    if (w !== undefined) {
      w.done = true;
      if (got !== w.helloTriple && got !== cur) {
        throw new Error(
          `sim RF2: sync for slot ${vp.slot} is ${got}, engine was ${w.helloTriple} at hello and is ${cur} now`,
        );
      }
    }
  };

  const onEvent = (vp: Vp, channel: string, event: string, payload: unknown): void => {
    const at = clock.now();
    let arr = seen.get(vp.slot);
    if (arr === undefined) {
      arr = [];
      seen.set(vp.slot, arr);
    }
    arr.push({ at, channel, event, payload });
    const p = obj(payload);
    if (p === null) return;
    if (event === 'you') {
      const b = payload as EvYou;
      if (typeof b.g === 'number') vp.g = b.g;
      if (vp.lateGrp) after(2500, () => joinGrp(vp));
      else joinGrp(vp);
    } else if (event === 'start') {
      const b = payload as EvStart;
      if (Array.isArray(b.nicks)) nicks = [...b.nicks];
      if (Array.isArray(b.grp)) grpOf = [...b.grp];
      if (vp.g < 0 && typeof vp.slot === 'number' && (grpOf[vp.slot] as number | undefined) !== undefined) {
        vp.g = grpOf[vp.slot] as number;
        if (vp.lateGrp) after(2500, () => joinGrp(vp));
        else joinGrp(vp);
      }
    } else if (event === 'role') {
      const b = payload as EvRole;
      if ((b.role === 'I' || b.role === 'S') && typeof b.r === 'number') vp.roles.set(b.r, b.role);
    } else if (event === 'round_start') {
      const b = payload as EvRoundStart;
      if (typeof b.r !== 'number' || typeof b.t0 !== 'number') return;
      vp.curRound = b.r;
      lastRoundStart = Math.max(lastRoundStart, b.r);
      vp.win = null;
      if (vp.dropped) return;
      const role = vp.roles.get(b.r);
      if (role === 'S') {
        const galawAt = b.t0 + (b.wr ?? 0) + (b.wa ?? 0);
        const delay = galawAt - clock.now() + 1000 + rng() * 2000;
        if (rng() < 0.3) {
          after(delay, () => submit(vp.pid, vp.slot, { kind: 'bluff', r: b.r }, null));
        } else {
          after(delay, () => {
            const order = vp.orders.get(b.r);
            const idx = order === undefined ? -1 : order.indexOf(vp.slot);
            if (order === undefined || idx < 1) {
              submit(vp.pid, vp.slot, { kind: 'bluff', r: b.r }, null);
              return;
            }
            const cutAt = Math.floor(rng() * idx);
            submit(vp.pid, vp.slot, { kind: 'cut', r: b.r, at: cutAt }, null);
          });
        }
      }
    } else if (event === 'order') {
      const b = payload as EvOrder;
      if (typeof b.r === 'number' && Array.isArray(b.order)) {
        vp.orders.set(b.r, [...b.order]);
        if (b.r === lastRoundStart) vp.needOrder = false;
      }
    } else if (event === 'accuse_open') {
      const b = payload as EvAccuseOpen;
      if (typeof b.r !== 'number' || typeof b.t0 !== 'number' || typeof b.dur !== 'number') return;
      vp.win = { openAt: b.t0, closesAt: b.t0 + b.dur };
      if (vp.dropped) return;
      if (vp.roles.get(b.r) !== 'I') return;
      const delay = 1000 + rng() * 11000;
      after(delay, () => {
        const members = grpOf.map((g, slot) => (g === vp.g ? slot : -1)).filter((s) => s >= 0 && s !== vp.slot);
        const pick: number = rng() < 0.15 || members.length === 0 ? -1 : (members[Math.floor(rng() * members.length)] as number);
        submit(vp.pid, vp.slot, { kind: 'accuse', r: b.r, pick }, { slot: vp.slot, kind: 'accuse', r: b.r, p: pick });
      });
    } else if (event === 'result') {
      vp.win = null;
    } else if (event === 'puzzle_start') {
      const b = payload as EvPuzzleStart;
      if (typeof b.p !== 'number' || typeof b.t0 !== 'number') return;
      vp.win = { openAt: b.t0 + b.dur - b.wans, closesAt: b.t0 + b.dur };
    } else if (event === 'puzzle') {
      const b = payload as { p: number };
      if (typeof b.p !== 'number') return;
      if (vp.dropped) return;
      const delay = 1000 + rng() * 11000;
      const pp = b.p;
      after(delay, () => {
        submit(
          vp.pid,
          vp.slot,
          { kind: 'answer', p: pp, pick: Math.floor(rng() * 4) },
          { slot: vp.slot, kind: 'answer', r: -1, p: pp },
        );
      });
    } else if (event === 'puzzle_result') {
      vp.win = null;
    } else if (event === 'chat_toggle') {
      const on = (p['on'] as boolean | undefined) === true;
      vp.chatOn = on;
    } else if (event === 'chat') {
      vp.lastGrp = clock.now();
    } else if (event === 'sync') {
      const s = payload as EvSync;
      applySync(vp, s);
      checkSync(vp, s);
    } else if (event === 'final') {
      vp.win = null;
    }
  };

  // Join all virtual players, then arm delivery drops.
  const slots: number[] = [];
  const pids: string[] = [];
  for (let i = 0; i < n; i++) {
    const pid = `sim-${seed}-${i}`;
    const nick = `P${i}`;
    const slot = await backend.joinRoom(code, pid, nick);
    slots.push(slot);
    pids[slot] = pid;
    const vp: Vp = {
      idx: i,
      pid,
      slot,
      g: -1,
      lid: `vp-${slot}`,
      transport: net.playerTransport(`vp-${slot}`),
      dropped: dropSlots.has(slot),
      lateGrp: lateSlots.has(slot),
      grpJoined: false,
      needOrder: false,
      lastHello: 0,
      roles: new Map(),
      orders: new Map(),
      curRound: -1,
      win: null,
      chatOn: true,
      lastSelf: Number.NEGATIVE_INFINITY,
      lastGrp: Number.NEGATIVE_INFINITY,
      chatN: 0,
    };
    vps.push(vp);
    bySlot.set(slot, vp);
    seen.set(slot, []);
    const roomCh = `room-${code}`;
    const privCh = `p-${pid}`;
    void vp.transport.joinRoom(code, (ev, payload) => onEvent(vp, roomCh, ev, payload));
    void vp.transport.joinPrivate(pid, (ev, payload) => onEvent(vp, privCh, ev, payload));
  }
  for (const d of o.dropDeliveries ?? []) {
    net.dropNext(`vp-${d.slot}`, d.event);
  }

  // RF2: three seeded drop/reconnect/hello cycles per game.
  const rr = mulberry32(seed ^ 0x51ab);
  const reSlots: number[] = [];
  while (reSlots.length < 3) {
    const s = Math.floor(rr() * n);
    if (!reSlots.includes(s)) reSlots.push(s);
  }
  const reconnects = reSlots.map((slot) => ({
    slot,
    at: 20000 + Math.floor(rr() * 130000),
    downUntil: 0,
    rejoined: false,
  }));

  // RF5: host blackouts skip tick() for 8 sim-seconds.
  const rb = mulberry32(seed ^ 0x9e37);
  const blackouts: Array<[number, number]> = [];
  for (let i = 0; i < (o.hostBlackouts ?? 0); i++) {
    const start = 40000 + i * 60000 + Math.floor(rb() * 20000);
    blackouts.push([start, start + BLACKOUT_MS]);
  }

  // Spy for room-level results and the final payload.
  net.subscribe('sim-spy', `room-${code}`, (event, payload) => {
    if (event === 'result') {
      // collected at the end from net.events; nothing needed here
    }
    if (event === 'final') {
      finalPayload = payload as EvFinal;
    }
  });

  // The host polls the lobby too: feed the joined players before starting.
  const lobbyPull = await backend.hostPull(code, hostKey, engine.pullAfter());
  engine.onActions(lobbyPull.actions, lobbyPull.players);

  let elapsed = 0;
  // Advance the clock until a promise settles, firing due player actions.
  // Engine sends and sleeps need clock advances; awaiting them bare would hang.
  const settle = async <Ts>(p: Promise<Ts>, capMs: number, what: string): Promise<Ts> => {
    let done = false;
    let val: Ts | undefined = undefined;
    let err: unknown = null;
    p.then(
      (x) => {
        done = true;
        val = x;
      },
      (e: unknown) => {
        done = true;
        err = e;
      },
    );
    let used = 0;
    while (!done) {
      if (used >= capMs) throw new Error(`sim: ${what} did not settle after ${capMs} sim-ms`);
      await clock.advance(STEP_MS);
      elapsed += STEP_MS;
      fireDue();
      if (submitErr !== null) throw submitErr;
      used += STEP_MS;
    }
    if (err !== null) throw err;
    return val as Ts;
  };

  await settle(engine.startGame(), 120000, 'startGame');

  const phone = new PhoneTracker();
  let phoneIdx = 0;
  const checkPhone = (): void => {
    const now = clock.now();
    const roomSends = net.events.filter((e) => e.kind === 'send' && e.event !== 'chat');
    phone.ingest(roomSends.slice(phoneIdx).map((e) => ({ event: e.event, payload: e.payload, at: e.at })));
    phoneIdx = roomSends.length;
    const model = phone.step(now);
    if (model.phase === 'lobby') return;
    const st = engine.getState();
    if (st.phase === 'lobby') return;
    const idx = st.phase === 'round' || st.phase === 'puzzle' ? st.r : -1;
    const same = model.phase === st.phase && model.step === st.step && (model.phase === 'final' || model.idx === idx);
    if (same) return;
    if (now - phone.lastTransitionAt <= T.TICK_MS + 50) return;
    if (phone.nearBoundary(now)) return;
    // An event-driven engine step whose entry event is still queued is fine.
    const has = (ev: string, id: number): boolean =>
      net.events.some((e) => e.kind === 'send' && e.event === ev && num(obj(e.payload)?.['r'] ?? obj(e.payload)?.['p']) === id);
    if (st.step === 'accuse' && !has('accuse_open', st.r)) return;
    if (st.step === 'result' && st.phase === 'round' && !has('result', st.r)) return;
    if (st.step === 'result' && st.phase === 'puzzle' && !has('puzzle_result', st.r)) return;
    if (st.step === 'role' && !has('round_start', st.r)) return;
    if (st.step === 'watch' && !has('puzzle_start', st.r)) return;
    throw new Error(
      `sim phone: phone shows ${model.phase}/${model.step}/${model.idx} but engine is ${st.phase}/${st.step}/${idx} at ${now}`,
    );
  };

  const doChat = (): void => {
    if (!wantChat) return;
    const now = clock.now();
    for (const vp of vps) {
      if (vp.dropped || vp.win === null || vp.g < 0) continue;
      const live = now >= vp.win.openAt && now < vp.win.closesAt;
      const r = canSend({
        live,
        hostOn: vp.chatOn,
        text: `m${vp.slot}-${vp.chatN}`,
        now,
        lastSelf: vp.lastSelf,
        lastGroup: vp.lastGrp,
        openAt: vp.win.openAt,
        closesAt: vp.win.closesAt,
        g: vp.g,
      });
      if (!r.ok) continue;
      vp.chatN += 1;
      vp.lastSelf = now;
      vp.lastGrp = now;
      void backend.submitAction(vp.pid, { kind: 'chat', text: r.text }).then(
        () => undefined,
        (e: unknown) => {
          submitErr = e;
        },
      );
    }
  };

  const maybeHelloRetry = (): void => {
    const now = clock.now();
    for (const vp of vps) {
      if (!vp.needOrder || vp.dropped) continue;
      if (now - vp.lastHello < 3000) continue;
      if (vp.orders.has(lastRoundStart)) {
        vp.needOrder = false;
        continue;
      }
      vp.lastHello = now;
      submit(vp.pid, vp.slot, { kind: 'hello' }, null);
    }
  };

  const keyOf = (): string => {
    const s = engine.getState();
    return `${s.phase}/${s.step}/${s.r}`;
  };
  snap();
  let lastKey = keyOf();

  const doReconnects = (): void => {
    // RF2 reconnects: 2 s transport gap, then rejoin + hello.
    for (const rc of reconnects) {
      const vp = bySlot.get(rc.slot);
      if (vp === undefined) continue;
      if (!rc.rejoined && elapsed >= rc.at) {
        rc.rejoined = true;
        rc.downUntil = elapsed + 2000;
        vp.transport.close();
      } else if (rc.rejoined && rc.downUntil > 0 && elapsed >= rc.downUntil) {
        rc.downUntil = 0;
        vp.transport = net.playerTransport(vp.lid);
        const roomCh = `room-${code}`;
        const privCh = `p-${vp.pid}`;
        void vp.transport.joinRoom(code, (ev, payload) => onEvent(vp, roomCh, ev, payload));
        void vp.transport.joinPrivate(vp.pid, (ev, payload) => onEvent(vp, privCh, ev, payload));
        if (vp.g >= 0 && vp.grpJoined) {
          const ch = `grp-${code}-${vp.g}`;
          void vp.transport.joinGroup(code, vp.g, (ev, payload) => onEvent(vp, ch, ev, payload));
        }
        const st = engine.getState();
        watches.push({
          slot: vp.slot,
          helloAt: clock.now(),
          helloTriple: tripleOf(st.phase, st.step, st.r, st.r),
          deadline: clock.now() + 15000,
          done: false,
        });
        submit(vp.pid, vp.slot, { kind: 'hello' }, null);
      }
    }
  };

  let nextTick = elapsed + T.TICK_MS;
  let nextPoll = elapsed + PACE.HOST_POLL_MS;
  let hostStartNextAt: number | null = null;
  let awaitingNextAt: number | null = null;
  let hostResumeAt: number | null = null;
  while (elapsed < MAX_MS) {
    if (finalPayload !== null) break;
    await clock.advance(STEP_MS);
    elapsed += STEP_MS;
    fireDue();
    if (submitErr !== null) throw submitErr;
    if (elapsed % 100 === 0) doChat();
    doReconnects();
    // The break. This is an explicit simulated host action: the fake host waits 2 s at the gate and
    // then presses "Simulan ang susunod na laro" (production waits for a real host click, forever).
    const view = engine.getView();
    if (view.awaitingNext === true) {
      if (awaitingNextAt === null) awaitingNextAt = clock.now();
      if (hostStartNextAt === null) hostStartNextAt = elapsed + 2000;
    }
    if (hostStartNextAt !== null && elapsed >= hostStartNextAt && view.awaitingNext === true) {
      hostResumeAt = clock.now();
      engine.resume();
    }
    const blacked = blackouts.some(([a, b]) => elapsed >= a && elapsed < b);
    if (elapsed >= nextTick) {
      nextTick = elapsed + T.TICK_MS;
      if (!blacked) {
        await settle(engine.tick(), 120000, 'tick');
        checkPhone();
      }
    }
    if (elapsed >= nextPoll) {
      nextPoll = elapsed + PACE.HOST_POLL_MS;
      const pull = await backend.hostPull(code, hostKey, engine.pullAfter());
      engine.onActions(pull.actions, pull.players);
    }
    for (const w of watches) {
      if (!w.done && clock.now() > w.deadline) {
        throw new Error(`sim RF2: slot ${w.slot} got no sync within 8 s of hello`);
      }
    }
    maybeHelloRetry();
    // RF3 restores wait for a quiet point (no traffic for 1.5 s) so no
    // engine continuation is mid-send when the state is serialized.
    if (restoreIdx < midRestores.length && elapsed >= (midRestores[restoreIdx] as number)) {
      const lastAt = net.events.length > 0 ? (net.events[net.events.length - 1] as { at: number }).at : 0;
      const overdue = elapsed >= (midRestores[restoreIdx] as number) + 30000;
      if (overdue || clock.now() - lastAt >= QUIET_MS) {
        const json = serializeState(engine.getState());
        snapshotBytes.push(json.length);
        engine = createEngine(deps, restoreState(json));
        lastKey = keyOf();
        restoreIdx += 1;
      }
    }
    const key = keyOf();
    if (key !== lastKey) {
      lastKey = key;
      snap();
    }
    if (finalPayload !== null) break;
  }
  if (finalPayload === null) {
    throw new Error(`sim-game: no final after ${elapsed} ms (n=${n} seed=${seed})`);
  }
  snap();

  // RF4 self-check: every in-window Inspector accuse must be scored (d !== 0).
  // Accuse opens per round come from the room events.
  const opens = new Map<number, { t0: number; dur: number }>();
  for (const e of net.events) {
    if (e.kind !== 'send' || e.event !== 'accuse_open') continue;
    const p = obj(e.payload);
    const r = p === null ? null : num(p['r']);
    const t0 = p === null ? null : num(p['t0']);
    const dur = p === null ? null : num(p['dur']);
    if (r !== null && t0 !== null && dur !== null) opens.set(r, { t0, dur });
  }
  const deltas = new Map<number, number[]>();
  for (const e of net.events) {
    if (e.kind !== 'send' || e.event !== 'result') continue;
    const p = obj(e.payload);
    const r = p === null ? null : num(p['r']);
    const d = p === null ? null : (p['d'] as unknown);
    if (r !== null && Array.isArray(d)) deltas.set(r, d as number[]);
  }
  for (const s of submissions) {
    if (s.kind !== 'accuse') continue;
    const w = opens.get(s.r);
    if (w === undefined) continue;
    if (s.at > w.t0 + w.dur) continue; // late: engine rightly ignores
    const d = deltas.get(s.r);
    if (d === undefined) throw new Error(`sim RF4: round ${s.r} has an accuse but no result`);
    if ((d[s.slot] as number | undefined) === 0) {
      const result = net.events.find((e) => {
        if (e.kind !== 'send' || e.event !== 'result') return false;
        const p = obj(e.payload);
        return p !== null && p['r'] === s.r;
      });
      const payload = result === undefined ? null : obj(result.payload);
      const sumingits = payload === null ? null : payload['s'];
      throw new Error(
        `sim RF4: in-window accuse by slot ${s.slot} in round ${s.r} was not scored (pick=${s.p}, at=${s.at}, window=${w.t0}+${w.dur}, sumingit=${JSON.stringify(sumingits)})`,
      );
    }
  }

  const results: GameLog['results'] = [];
  for (const e of net.events) {
    if (e.kind !== 'send' || !e.channel.startsWith('room-')) continue;
    if (e.event === 'result') results.push({ kind: 'result', payload: e.payload as ResultPayload });
    if (e.event === 'puzzle_result') {
      results.push({ kind: 'puzzle_result', payload: e.payload as PuzzleResultPayload });
    }
  }

  return {
    net,
    engine,
    slots,
    pids,
    seen,
    snapshotBytes,
    finalPayload,
    simSeconds: elapsed / 1000,
    awaitingNextAt,
    hostResumeAt,
    results,
  };
}
