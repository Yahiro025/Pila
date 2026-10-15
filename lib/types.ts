// Spec §5, with marked changes (D11, D12) and additive fields.
import type { ResultPayload, PuzzleResultPayload, PuzzlePayload } from './protocol';   // type-only; erased at runtime, so the protocol.ts cycle is harmless

export type Role = 'I' | 'S';              // Inspector, Sumingit
export type Slot = number;                 // 0..59, set by join_room

export type Action =
  | { kind: 'hello' }
  | { kind: 'chat'; text: string }
  | { kind: 'cut';    r: number; at: number }           // new index in line (0 = front)
  | { kind: 'bluff';  r: number }
  | { kind: 'accuse'; r: number; pick: Slot | -1 }      // -1 = Walang sumingit
  | { kind: 'answer'; p: number; pick: number };        // option index

export interface ActionRow {
  id: number; pid: string; kind: Action['kind'];
  payload: Action;
  created_at: number;                                   // CHANGED (D11): ms, DB clock (host_pull `t`)
}

export interface Player { pid: string; slot: Slot; nick: string; }

export interface RoundGroup {
  g: number;
  members: Slot[];
  sumingit: Slot | -1;
  order: Slot[];
  after: Slot[];
  cutAt: number | null;
  cutTime: number | null;                               // additive: server-ms the valid cut was accepted (D14)
  accuse: Record<Slot, { pick: Slot | -1; t: number; at?: number } | undefined>;   // CHANGED (D12)
  bluff?: boolean;                                      // additive (§6 "First action wins"): the Sumingit bluffed, so a later cut is ignored
}

export type Op = { op: 'deq' } | { op: 'enq'; x: Slot };
export type Ask = 'front' | 'rear' | 'order';

export interface Puzzle {
  names: Slot[];
  ops: Op[];
  ask: Ask;
  opts: Slot[][];              // D8: always 4 options, each a Slot[]
  right: number;               // option index, never leaves the host
}

export interface HostState {
  code: string;
  hostKey: string;
  phase: 'lobby' | 'round' | 'puzzle' | 'final';
  step: string;                // 'role' | 'memorize' | 'galaw' | 'accuse' | 'result' | 'watch' | 'answer'
  r: number;                   // 0..2 rounds; reset to 0 on entering the puzzle phase, then 0..2 puzzles
  fairRound: number;
  used: Slot[];
  players: Player[];
  groups: RoundGroup[];
  puzzles: Puzzle[][];         // [g][p]
  score: number[];             // total by slot
  prevRank: number[];          // rank by slot before this result; [] before the first result (D10)
  lastActionId: number;
  chatOn: boolean;             // initial value: true
  // additive:
  drawnRound: number;          // -1 = none; round index whose Sumingit draw is persisted (D38)
  drawnPuzzles: boolean;       // puzzles drawn and persisted
  sentStart: boolean;          // the current step's opening sends completed
  stepStart: number;           // server-ms the current step began
  deadline: number;            // server-ms the current step ends (0 = none)
  galawStart: number;          // server-ms galaw began (= memorize deadline)
  accuseOpenAt: number;        // server-ms accuse_open was sent (0 = not yet)
  accuseDur: number;           // scaled accuse window ms actually sent
  answerOpenAt: number;        // server-ms the puzzle answer window opened
  pzAnswers: Record<Slot, number | undefined>;     // current puzzle, first answer wins (by created_at)
  pzAt: Record<Slot, number | undefined>;          // created_at of that answer
  recentIds: number[];         // last <= 300 processed action ids (D37)
  pauseRequested: boolean;
  paused: boolean;
  awaitingNext: boolean;       // additive: true only while the round phase has finished and the host
                               // has not started the puzzle phase yet (the host break / gate).
  speed: number;               // 1, or 0.4 with ?fast=1 on /host (D4)
  lastResult: ResultPayload | PuzzleResultPayload | null;
  helloSeen: Record<string, number>;               // pid -> last hello server-ms (rate limit)
  chatSeen?: { self: Record<string, number>; group: Record<string, number> }; // D56; optional for older saved rooms
}

export interface PlayerState {
  awaitingNextGame?: boolean;
  code: string; pid: string; nick: string;
  slot?: Slot; g?: number;
  nicks: string[]; grp: number[];
  phase: HostState['phase'] | 'join' | 'wait';
  step: string; role?: Role;
  order: Slot[]; t0: number; dur: number;
  myScore: number; myRank: number; move: number;
  chat: Array<{ slot: Slot; text: string }>;     // slot -1 = system line (D42)
  chatOn: boolean;
  // additive:
  r: number; p: number;
  wr: number; wa: number; wm: number; wc: number; wans: number;
  orderR: number;                                // round the stored `order` belongs to (-1 = none)
  line?: { order: Slot[]; at: number; r: number };
  pendingLine?: { order: Slot[]; at: number; r: number };   // additive (Wave 1 review): `line` for a future round, adopted when its round_start arrives (D22)
  answered: boolean;                             // own action already sent this step
  roundResult?: ResultPayload;
  puzzleResult?: PuzzleResultPayload;
  puzzle?: PuzzlePayload;
  tot: number[]; rk: number[]; mv: number[];
  podium?: Array<[Slot, number]>;
  connection: 'ok' | 'down';
  joinError?: 'full' | 'closed' | 'dup_nick' | 'no_room' | 'bad_nick' | 'network';
  serverOffset: number;
  lastChatSelf: number; lastChatGroup: number;   // server-ms, for lib/chat-rules.ts
}
