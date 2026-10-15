import type { PlayerState, Slot, Role } from './types';
import type {
  EvYou,
  EvRole,
  EvStart,
  EvRoundStart,
  EvOrder,
  EvLine,
  EvAccuseOpen,
  ResultPayload,
  EvPuzzleStart,
  PuzzlePayload,
  PuzzleResultPayload,
  EvChatToggle,
  EvChat,
  EvFinal,
  EvSync,
} from './protocol';
import { T, PACE, GNAMES } from './protocol';
import { puzzleTimeline } from './puzzle';
import { SYS } from './copy';

export type PlayerAction =
  | { type: 'joined'; slot: Slot }
  | { type: 'joinError'; code: NonNullable<PlayerState['joinError']> }
  | { type: 'event'; event: string; payload: unknown; now: number }
  | { type: 'answered' }
  | { type: 'chatSent'; slot: Slot; text: string; now: number }
  | { type: 'conn'; status: 'ok' | 'down' }
  | { type: 'offset'; ms: number }
  | { type: 'hostChat'; on: boolean };

export function initialPlayer(code: string, pid: string, nick: string): PlayerState {
  return {
    code,
    pid,
    nick,
    slot: undefined,
    g: undefined,
    nicks: [],
    grp: [],
    phase: 'join',
    step: 'join',
    role: undefined,
    order: [],
    t0: 0,
    dur: 0,
    myScore: 0,
    myRank: 0,
    move: 0,
    chat: [],
    chatOn: true,
    r: 0,
    p: 0,
    wr: 0,
    wa: 0,
    wm: 0,
    wc: 0,
    wans: 0,
    orderR: -1,
    line: undefined,
    pendingLine: undefined,
    answered: false,
    roundResult: undefined,
    puzzleResult: undefined,
    puzzle: undefined,
    tot: [],
    rk: [],
    mv: [],
    podium: undefined,
    connection: 'ok',
    joinError: undefined,
    serverOffset: 0,
    lastChatSelf: 0,
    lastChatGroup: 0,
  };
}



const CHAT_CAP = 60;

/**
 * Which channel may carry which event (review item 4, trust). The player client subscribes to
 * three channels - `room-{code}`, `p-{pid}` and `grp-{code}-{g}` (lib/protocol.ts) - and an event
 * that arrives on any other channel is ignored, so a forged host-only broadcast cannot spoof a
 * role, an order or a score.
 */
export type ChannelKind = 'room' | 'priv' | 'grp';

const CHANNEL_EVENTS: Record<ChannelKind, readonly string[]> = {
  room: ['start', 'round_start', 'accuse_open', 'result', 'puzzle_start', 'puzzle_result', 'chat_toggle', 'final', 'game_break'],
  priv: ['you', 'role', 'sync'],
  grp: ['order', 'line', 'puzzle', 'chat'],
};

export function channelAllowsEvent(kind: ChannelKind, event: string): boolean {
  return CHANNEL_EVENTS[kind].indexOf(event) !== -1;
}

/**
 * Group guard (review item 3): `EvSync.g` may be -1 for a slot that is in no group, and a player
 * state that never received `you` has no `g` at all. Group traffic (group subscription, group
 * chat) is only ever sent when this holds.
 */
export function hasGroup(g: unknown): g is number {
  return typeof g === 'number' && Number.isInteger(g) && g >= 0;
}

/** The player's group name, derived from `g` or from the roster, or undefined when he has no group. */
function groupLabel(s: PlayerState): string | undefined {
  const known = s.g;
  const fromRoster = s.slot === undefined ? undefined : s.grp[s.slot];
  const g = hasGroup(known) ? known : fromRoster;
  if (g === undefined || !hasGroup(g) || g >= GNAMES.length) return undefined;
  return GNAMES[g];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isSlot(v: unknown): v is Slot {
  return typeof v === 'number' && Number.isInteger(v) && v >= -1 && v <= 59;
}

function isSlotList(v: unknown): v is Slot[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isInteger(x));
}

function isStringList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isNumberList(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'number');
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function appendChat(
  chat: Array<{ slot: Slot; text: string }>,
  entry: { slot: Slot; text: string },
): Array<{ slot: Slot; text: string }> {
  const next = chat.concat([entry]);
  return next.length > CHAT_CAP ? next.slice(next.length - CHAT_CAP) : next;
}

function sysLine(text: string): { slot: Slot; text: string } {
  return { slot: -1, text };
}

function scoreOf(tot: number[], rk: number[], mv: number[], slot: Slot | undefined): { myScore: number; myRank: number; move: number } | undefined {
  if (slot === undefined) return undefined;
  const t = tot[slot];
  const r = rk[slot];
  const m = mv[slot];
  if (typeof t !== 'number' || typeof r !== 'number' || typeof m !== 'number') return undefined;
  return { myScore: t, myRank: r, move: m };
}

function onYou(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const slot = num(p['slot']);
  const g = num(p['g']);
  if (slot === undefined || g === undefined || !Number.isInteger(slot) || slot < 0 || !Number.isInteger(g) || g < 0) return null;
  const next: PlayerState = { ...s, slot, g };
  if (next.phase === 'join') {
    next.phase = 'wait';
    next.step = 'wait';
  }
  return next;
}

function onStart(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const raw = p as { nicks?: unknown; grp?: unknown };
  if (!isStringList(raw.nicks) || !isNumberList(raw.grp)) return null;
  const nicks = raw.nicks.slice();
  const grp = raw.grp.slice();
  const next: PlayerState = { ...s, nicks, grp };
  if (next.phase === 'join') {
    next.phase = 'wait';
    next.step = 'wait';
  }
  if (next.slot !== undefined) {
    const g = grp[next.slot];
    if (typeof g === 'number' && Number.isInteger(g) && g >= 0) next.g = g;
  }
  return next;
}

function onRole(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const r = num(p['r']);
  const role = (p as Record<string, unknown>)['role'];
  if (r === undefined || !Number.isInteger(r) || r < 0) return null;
  if (role !== 'I' && role !== 'S') return null;
  return { ...s, role: role as Role };
}

function onRoundStart(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const r = num(p['r']);
  const t0 = num(p['t0']);
  const wr = num(p['wr']);
  const wa = num(p['wa']);
  const wm = num(p['wm']);
  const wc = num(p['wc']);
  if (r === undefined || t0 === undefined || wr === undefined || wa === undefined || wm === undefined || wc === undefined) return null;
  if (!Number.isInteger(r) || r < 0) return null;
  if (s.phase === 'round' && r < s.r) return s;   // R1-2: stale round_start never rewinds the round
  const keepOrder = s.orderR === r;
  let line: PlayerState['line'] = undefined;   // R1-1: adopt a buffered future line, drop stale data
  if (s.line !== undefined && s.line.r === r) line = { order: s.line.order.slice(), at: s.line.at, r: s.line.r };
  else if (s.pendingLine !== undefined && s.pendingLine.r === r) line = { order: s.pendingLine.order.slice(), at: s.pendingLine.at, r: s.pendingLine.r };
  let pendingLine: PlayerState['pendingLine'] = undefined;
  if (s.pendingLine !== undefined && s.pendingLine.r > r) pendingLine = { order: s.pendingLine.order.slice(), at: s.pendingLine.at, r: s.pendingLine.r };
  // D42 (demo 566): the round's local sys line, `Round n · Grupo X`. Rounds are 1-based.
  const label = groupLabel(s);
  const chat = label === undefined ? s.chat : appendChat(s.chat, sysLine(SYS.round(r + 1, label)));
  const next: PlayerState = {
    ...s,
    phase: 'round',
    step: 'role',
    r,
    t0,
    wr,
    wa,
    wm,
    wc,
    answered: false,
    roundResult: undefined,
    order: keepOrder ? s.order.slice() : [],
    orderR: keepOrder ? s.orderR : -1,
    line,
    pendingLine,
    chat,
  };
  return next;
}

function onOrder(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const r = num(p['r']);
  const order = p['order'];
  if (r === undefined || !Number.isInteger(r) || r < 0) return null;
  if (!isSlotList(order)) return null;
  if (r < s.r) return s;
  if (r < s.orderR) return s;
  return { ...s, order: (order as Slot[]).slice(), orderR: r };
}

function onLine(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const r = num(p['r']);
  const order = p['order'];
  const at = num(p['at']);
  if (r === undefined || at === undefined || !Number.isInteger(r) || !Number.isInteger(at) || at < 0) return null;
  if (!isSlotList(order)) return null;
  if (at >= (order as Slot[]).length) return null;
  if (r < s.r) return s;   // stale line: never touches line or pendingLine
  if (r === s.r) return { ...s, line: { order: (order as Slot[]).slice(), at, r } };
  // R1-1: future line (grp ahead of room): buffer it; never leak it into the current display.
  if (s.pendingLine !== undefined && r < s.pendingLine.r) return s;
  return { ...s, pendingLine: { order: (order as Slot[]).slice(), at, r } };
}

function onAccuseOpen(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const r = num(p['r']);
  const t0 = num(p['t0']);
  const dur = num(p['dur']);
  if (r === undefined || t0 === undefined || dur === undefined) return null;
  if (!Number.isInteger(r) || r < 0) return null;
  if (s.phase !== 'round' || r !== s.r) return s;   // R5-5: stale accuse_open never rewrites r/t0/dur nor appends sys
  const next: PlayerState = { ...s, step: 'accuse', r, t0, dur, chat: appendChat(s.chat, sysLine('Bukas ang chat. 15 segundo.')) };
  return next;
}

function validResultPayload(p: unknown): p is ResultPayload {
  if (!isRecord(p)) return false;
  const r = num(p['r']);
  if (r === undefined || !Number.isInteger(r)) return false;
  if (!Array.isArray(p['s']) || !Array.isArray(p['d']) || !Array.isArray(p['top']) || !Array.isArray(p['rk']) || !Array.isArray(p['mv']) || !Array.isArray(p['tot'])) return false;
  return true;
}

function onResult(s: PlayerState, p: unknown): PlayerState | null {
  if (!validResultPayload(p)) return null;
  if (s.phase !== 'round') return s;
  if ((p as ResultPayload).r !== s.r) return s;
  const payload = p as ResultPayload;
  const tot = (payload.tot as number[]).slice();
  const rk = (payload.rk as number[]).slice();
  const mv = (payload.mv as number[]).slice();
  const next: PlayerState = {
    ...s,
    step: 'result',
    roundResult: { r: payload.r, s: (payload.s as number[]).slice(), d: (payload.d as number[]).slice(), top: (payload.top as Array<[Slot, number]>).map((t) => [t[0], t[1]] as [Slot, number]), rk: rk.slice(), mv: mv.slice(), tot: tot.slice() },
    tot: tot.slice(),
    rk: rk.slice(),
    mv: mv.slice(),
  };
  const sc = scoreOf(tot, rk, mv, s.slot);
  if (sc !== undefined) {
    next.myScore = sc.myScore;
    next.myRank = sc.myRank;
    next.move = sc.move;
  }
  return next;
}

function onPuzzleStart(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const pu = num(p['p']);
  const t0 = num(p['t0']);
  const dur = num(p['dur']);
  const wans = num(p['wans']);
  if (pu === undefined || t0 === undefined || dur === undefined || wans === undefined) return null;
  if (!Number.isInteger(pu) || pu < 0) return null;
  const keepPuzzle = s.puzzle !== undefined && s.puzzle.p === pu;
  const next: PlayerState = {
    ...s,
    phase: 'puzzle',
    awaitingNextGame: false,
    step: 'watch',
    p: pu,
    t0,
    dur,
    wans,
    answered: false,
    puzzleResult: undefined,
    line: undefined,
    // D42 (demo 638): the puzzle's local sys line, `Puzzle n / 3`. Puzzles are 1-based.
    chat: appendChat(s.chat, sysLine(SYS.puzzle(pu + 1))),
    puzzle: keepPuzzle ? { p: s.puzzle!.p, names: s.puzzle!.names.slice(), ops: s.puzzle!.ops.map((o) => ({ ...o })), ask: s.puzzle!.ask, opts: s.puzzle!.opts.map((o) => o.slice()) } : undefined,
  };
  return next;
}

function validPuzzle(p: unknown): p is PuzzlePayload {
  if (!isRecord(p)) return false;
  const pu = num(p['p']);
  if (pu === undefined || !Number.isInteger(pu) || pu < 0) return false;
  if (!isSlotList(p['names'])) return false;
  if (!Array.isArray(p['ops'])) return false;
  const ask = p['ask'];
  if (ask !== 'front' && ask !== 'rear' && ask !== 'order') return false;
  const opts = p['opts'];
  if (!Array.isArray(opts)) return false;
  for (const o of opts) {
    if (!isSlotList(o)) return false;
  }
  for (const o of p['ops'] as unknown[]) {
    if (!isRecord(o)) return false;
    if (o['op'] !== 'deq' && o['op'] !== 'enq') return false;
    if (o['op'] === 'enq' && !isSlot(o['x'])) return false;
  }
  return true;
}

function onPuzzle(s: PlayerState, p: unknown): PlayerState | null {
  if (!validPuzzle(p)) return null;
  const payload = p as PuzzlePayload;
  if (s.phase === 'puzzle' && payload.p < s.p) return s;
  return {
    ...s,
    puzzle: { p: payload.p, names: payload.names.slice(), ops: payload.ops.map((o) => ({ ...o })), ask: payload.ask, opts: payload.opts.map((o) => o.slice()) },
  };
}

function validPuzzleResult(p: unknown): p is PuzzleResultPayload {
  if (!isRecord(p)) return false;
  const pu = num(p['p']);
  if (pu === undefined || !Number.isInteger(pu)) return false;
  if (!Array.isArray(p['ans']) || !Array.isArray(p['d']) || !Array.isArray(p['top']) || !Array.isArray(p['rk']) || !Array.isArray(p['mv']) || !Array.isArray(p['tot'])) return false;
  return true;
}

function onPuzzleResult(s: PlayerState, p: unknown): PlayerState | null {
  if (!validPuzzleResult(p)) return null;
  if (s.phase !== 'puzzle') return s;
  if ((p as PuzzleResultPayload).p !== s.p) return s;
  const payload = p as PuzzleResultPayload;
  const tot = (payload.tot as number[]).slice();
  const rk = (payload.rk as number[]).slice();
  const mv = (payload.mv as number[]).slice();
  const next: PlayerState = {
    ...s,
    step: 'result',
    puzzleResult: { p: payload.p, ans: (payload.ans as number[]).slice(), d: (payload.d as number[]).slice(), top: (payload.top as Array<[Slot, number]>).map((t) => [t[0], t[1]] as [Slot, number]), rk: rk.slice(), mv: mv.slice(), tot: tot.slice() },
    tot: tot.slice(),
    rk: rk.slice(),
    mv: mv.slice(),
  };
  const sc = scoreOf(tot, rk, mv, s.slot);
  if (sc !== undefined) {
    next.myScore = sc.myScore;
    next.myRank = sc.myRank;
    next.move = sc.move;
  }
  return next;
}

function onChatToggle(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const on = p['on'];
  if (typeof on !== 'boolean') return null;
  return { ...s, chatOn: on, chat: appendChat(s.chat, sysLine(on ? 'Binuksan ng host ang chat.' : 'Pinatay ng host ang chat.')) };
}

function onChat(s: PlayerState, p: unknown, now: number): PlayerState | null {
  if (!isRecord(p)) return null;
  const slot = p['slot'];
  const text = p['text'];
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot > 59) return null;   // R1-3: remote slot -1 is a sys line, never a remote chat
  if (typeof text !== 'string') return null;
  // The host relays to every group member, including the optimistic sender.
  if (slot === s.slot) return { ...s, lastChatGroup: now };
  return { ...s, chat: appendChat(s.chat, { slot, text }), lastChatGroup: now };
}

function onFinal(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const podium = p['podium'];
  const rk = p['rk'];
  const tot = p['tot'];
  if (!Array.isArray(podium) || !Array.isArray(rk) || !Array.isArray(tot)) return null;
  for (const row of podium) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'number' || typeof row[1] !== 'number') return null;
  }
  if (!isNumberList(rk) || !isNumberList(tot)) return null;
  const next: PlayerState = {
    ...s,
    phase: 'final',
    step: 'final',
    podium: (podium as Array<[Slot, number]>).map((t) => [t[0], t[1]] as [Slot, number]),
    rk: (rk as number[]).slice(),
    tot: (tot as number[]).slice(),
  };
  if (s.slot !== undefined) {
    const t = (tot as number[])[s.slot];
    const r = (rk as number[])[s.slot];
    if (typeof t === 'number') next.myScore = t;
    if (typeof r === 'number') next.myRank = r;
  }
  return next;
}

function onSync(s: PlayerState, p: unknown): PlayerState | null {
  if (!isRecord(p)) return null;
  const phase = p['phase'];
  const step = p['step'];
  if (phase !== 'round' && phase !== 'puzzle' && phase !== 'final') return null;
  if (typeof step !== 'string') return null;
  const r = num(p['r']);
  const pu = num(p['p']);
  const t0 = num(p['t0']);
  const dur = num(p['dur']);
  const slot = num(p['slot']);
  const g = num(p['g']);
  if (r === undefined || pu === undefined || t0 === undefined || dur === undefined) return null;
  if (!Number.isInteger(r) || !Number.isInteger(pu)) return null;
  if (slot === undefined || g === undefined || !Number.isInteger(slot) || !Number.isInteger(g)) return null;
  const nicks = p['nicks'];
  const grp = p['grp'];
  if (!isStringList(nicks) || !isNumberList(grp)) return null;
  const tot = p['tot'];
  const rk = p['rk'];
  const mv = p['mv'];
  if (!isNumberList(tot) || !isNumberList(rk) || !isNumberList(mv)) return null;
  const chatOn = p['chatOn'];
  const answered = p['answered'];
  if (typeof chatOn !== 'boolean' || typeof answered !== 'boolean') return null;

  const next: PlayerState = {
    ...s,
    phase,
    step,
    r,
    p: pu,
    t0,
    dur,
    slot,
    g,
    nicks: (nicks as string[]).slice(),
    grp: (grp as number[]).slice(),
    tot: (tot as number[]).slice(),
    rk: (rk as number[]).slice(),
    mv: (mv as number[]).slice(),
    chatOn,
    answered,
    awaitingNextGame: p['awaitingNextGame'] === true,
  };

  const role = p['role'];
  if (role === 'I' || role === 'S') next.role = role;
  else next.role = undefined;

  const wr = num(p['wr']);
  const wa = num(p['wa']);
  const wm = num(p['wm']);
  const wc = num(p['wc']);
  const wans = num(p['wans']);
  if (wr !== undefined) next.wr = wr;
  if (wa !== undefined) next.wa = wa;
  if (wm !== undefined) next.wm = wm;
  if (wc !== undefined) next.wc = wc;
  if (wans !== undefined) next.wans = wans;

  const order = p['order'];
  if (isSlotList(order)) {
    next.order = (order as Slot[]).slice();
    next.orderR = r;
  } else {
    next.order = [];
    next.orderR = -1;
  }

  const line = p['line'];
  if (isRecord(line) && isSlotList(line['order']) && isSlot(line['at'])) {
    next.line = { order: (line['order'] as Slot[]).slice(), at: line['at'] as number, r };
  } else {
    next.line = undefined;
  }
  next.pendingLine = undefined;   // sync is authoritative: drop any buffered future line

  const puzzle = p['puzzle'];
  if (validPuzzle(puzzle)) {
    const pz = puzzle as PuzzlePayload;
    next.puzzle = { p: pz.p, names: pz.names.slice(), ops: pz.ops.map((o) => ({ ...o })), ask: pz.ask, opts: pz.opts.map((o) => o.slice()) };
  } else {
    next.puzzle = undefined;
  }

  next.roundResult = undefined;
  next.puzzleResult = undefined;
  const result = p['result'];
  if (step === 'result' && isRecord(result)) {
    if (phase === 'round' && validResultPayload(result)) {
      const rp = result as ResultPayload;
      next.roundResult = { r: rp.r, s: (rp.s as number[]).slice(), d: (rp.d as number[]).slice(), top: (rp.top as Array<[Slot, number]>).map((t) => [t[0], t[1]] as [Slot, number]), rk: (rp.rk as number[]).slice(), mv: (rp.mv as number[]).slice(), tot: (rp.tot as number[]).slice() };
    } else if (phase === 'puzzle' && validPuzzleResult(result)) {
      const pr = result as PuzzleResultPayload;
      next.puzzleResult = { p: pr.p, ans: (pr.ans as number[]).slice(), d: (pr.d as number[]).slice(), top: (pr.top as Array<[Slot, number]>).map((t) => [t[0], t[1]] as [Slot, number]), rk: (pr.rk as number[]).slice(), mv: (pr.mv as number[]).slice(), tot: (pr.tot as number[]).slice() };
    }
  }

  const podium = p['podium'];
  if (podium !== undefined) {
    if (Array.isArray(podium)) {
      let ok = true;
      for (const row of podium) {
        if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'number' || typeof row[1] !== 'number') { ok = false; break; }
      }
      if (ok) next.podium = (podium as Array<[Slot, number]>).map((t) => [t[0], t[1]] as [Slot, number]);
      else next.podium = undefined;
    } else {
      next.podium = undefined;
    }
  } else {
    next.podium = undefined;
  }

  const sc = scoreOf(next.tot, next.rk, next.mv, next.slot);
  if (sc !== undefined) {
    next.myScore = sc.myScore;
    next.myRank = sc.myRank;
    next.move = sc.move;
  }
  return next;
}

export function playerReducer(s: PlayerState, a: PlayerAction): PlayerState {
  try {
    switch (a.type) {
      case 'joined': {
        if (typeof a.slot !== 'number' || !Number.isInteger(a.slot) || a.slot < 0) return s;
        return { ...s, slot: a.slot, phase: 'wait', step: 'wait', joinError: undefined };
      }
      case 'joinError': {
        return { ...s, joinError: a.code };
      }
      case 'answered': {
        return { ...s, answered: true };
      }
      case 'chatSent': {
        if (!isSlot(a.slot) || typeof a.text !== 'string') return s;
        if (typeof a.now !== 'number' || !Number.isFinite(a.now)) return s;
        return { ...s, chat: appendChat(s.chat, { slot: a.slot, text: a.text }), lastChatSelf: a.now, lastChatGroup: a.now };
      }
      case 'conn': {
        if (a.status !== 'ok' && a.status !== 'down') return s;
        return { ...s, connection: a.status };
      }
      case 'offset': {
        if (typeof a.ms !== 'number' || !Number.isFinite(a.ms)) return s;
        return { ...s, serverOffset: a.ms };
      }
      case 'hostChat': {
        if (typeof a.on !== 'boolean') return s;
        return { ...s, chatOn: a.on, chat: appendChat(s.chat, sysLine(a.on ? 'Binuksan ng host ang chat.' : 'Pinatay ng host ang chat.')) };
      }
      case 'event': {
        if (typeof a.event !== 'string') return s;
        const now = typeof a.now === 'number' && Number.isFinite(a.now) ? a.now : 0;
        let next: PlayerState | null = null;
        switch (a.event) {
          case 'you': next = onYou(s, a.payload); break;
          case 'start': next = onStart(s, a.payload); break;
          case 'role': next = onRole(s, a.payload); break;
          case 'round_start': next = onRoundStart(s, a.payload); break;
          case 'order': next = onOrder(s, a.payload); break;
          case 'line': next = onLine(s, a.payload); break;
          case 'accuse_open': next = onAccuseOpen(s, a.payload); break;
          case 'result': next = onResult(s, a.payload); break;
          case 'game_break':
            if (isRecord(a.payload) && a.payload['next'] === 'puzzle' && s.phase === 'round' && s.r === 2) {
              next = { ...s, awaitingNextGame: true };
            }
            break;
          case 'puzzle_start': next = onPuzzleStart(s, a.payload); break;
          case 'puzzle': next = onPuzzle(s, a.payload); break;
          case 'puzzle_result': next = onPuzzleResult(s, a.payload); break;
          case 'chat_toggle': next = onChatToggle(s, a.payload); break;
          case 'chat': next = onChat(s, a.payload, now); break;
          case 'final': next = onFinal(s, a.payload); break;
          case 'sync': next = onSync(s, a.payload); break;
          default: return s;
        }
        if (next === null) return s;
        return next;
      }
      default:
        return s;
    }
  } catch {
    return s;
  }
}

export function stepAt(s: PlayerState, serverNow: number): string {
  if (s.phase === 'join') return 'join';
  if (s.phase === 'wait') return 'wait';
  if (s.phase === 'lobby') return 'wait';
  if (s.phase === 'final') return 'final';
  if (s.phase === 'round') {
    if (s.step === 'accuse' || s.step === 'result') return s.step;
    if (serverNow - s.t0 < s.wr) return 'role';
    if (serverNow - s.t0 < s.wr + s.wa) return 'memorize';
    return 'galaw';
  }
  if (s.phase === 'puzzle') {
    if (s.step === 'result') return 'result';
    const tl = puzzleTimeline({ t0: s.t0, dur: s.dur, wans: s.wans }, 0);
    if (serverNow < tl.answerOpen) return 'watch';
    return 'answer';
  }
  return 'wait';
}

export type Screen =
  | 'join' | 'closed' | 'full' | 'wait'
  | 'role' | 'tandaan' | 'galaw' | 'accuse' | 'result'
  | 'pwatch' | 'panswer' | 'presult' | 'final';

export function screenFor(s: PlayerState, serverNow: number): Screen {
  if (s.joinError === 'closed') return 'closed';
  if (s.joinError === 'full') return 'full';
  if (s.phase === 'join') return 'join';
  if (s.phase === 'wait' || s.phase === 'lobby') return 'wait';
  if (s.phase === 'final') return 'final';
  if (s.phase === 'round') {
    const st = stepAt(s, serverNow);
    if (st === 'role') return 'role';
    if (st === 'memorize') return 'tandaan';
    if (st === 'galaw') return 'galaw';
    if (st === 'accuse') return 'accuse';
    if (st === 'result') return 'result';
    return 'wait';
  }
  if (s.phase === 'puzzle') {
    const st = stepAt(s, serverNow);
    if (st === 'watch') return 'pwatch';
    if (st === 'answer') return 'panswer';
    if (st === 'result') return 'presult';
    return 'wait';
  }
  return 'wait';
}

export function chatWindow(s: PlayerState, serverNow: number): { open: boolean; openAt: number; closesAt: number } {
  void PACE.CHAT_CLOSE_LEAD_MS;
  if (s.phase === 'join' || s.phase === 'wait' || s.phase === 'final' || s.phase === 'lobby') {
    return { open: false, openAt: 0, closesAt: 0 };
  }
  if (s.phase === 'round') {
    const openAt = s.t0;
    const closesAt = s.t0 + s.dur;
    // R4-3/R5-6: a missed result must not leave chat open forever; the deadline binds like the puzzle branch.
    return { open: s.step === 'accuse' && serverNow >= openAt && serverNow < closesAt, openAt, closesAt };
  }
  const tl = puzzleTimeline({ t0: s.t0, dur: s.dur, wans: s.wans }, 0);
  const openAt = tl.answerOpen;
  const closesAt = tl.answerEnd;
  const open = s.step !== 'result' && serverNow >= openAt && serverNow < closesAt;
  return { open, openAt, closesAt };
}

export type { EvYou, EvRole, EvStart, EvRoundStart, EvOrder, EvLine, EvAccuseOpen, EvPuzzleStart, PuzzlePayload, EvChatToggle, EvChat, EvFinal, EvSync };
