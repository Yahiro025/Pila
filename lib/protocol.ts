import type { Slot, Role, Op, Ask, HostState } from './types';

export const MAX_PLAYERS = 60;
export const MIN_PLAYERS = 4;
export const ROUNDS = 3;
export const PUZZLES = 3;

// Informational dwell windows (role card, memorize countdown, round/puzzle
// results, puzzle watch) are deliberately slow so they stay readable. The
// gameplay windows (galaw, cut show, accuse, puzzle answer) keep their pace.
// SPEED_FAST scales the active steps only: the role card, the puzzle watch and
// both result screens keep their full length at ?fast=1.
export const T = {
  ROLE_MS: 6000, MEMORIZE_STEPS: 4, MEMORIZE_STEP_MS: 1500, GALAW_MS: 8000, CUT_SHOW_MS: 1500,
  ACCUSE_MS: 15000, ROUND_RESULT_MS: 10000,
  PUZ_WATCH_MS: 5000, PUZ_STEP_MS: 2200, PUZ_ANSWER_MS: 15000, PUZ_RESULT_MS: 10000,
  START_WAIT_MS: 5000, TICK_MS: 250,
} as const;

export const PACE = {
  PRIVATE_GAP_MS: 25, GROUP_GAP_MS: 25, ROOM_GAP_MS: 1200,
  BUDGET_EVENTS_PER_S: 90,                       // D21
  HOST_POLL_MS: 700, PULL_OVERLAP: 300,          // D37
  CHAT_COOLDOWN_MS: 6000, CHAT_GROUP_GAP_MS: 3000, CHAT_GROUP_STAGGER_MS: 250, CHAT_CLOSE_LEAD_MS: 1500, CHAT_MAX: 80,   // D1 (stagger = gap / 12 groups)
  JOIN_JITTER_MS: 2000,
  SEND_RETRIES: 2, SEND_RETRY_MS: 100,           // D43
} as const;

export const SCORE = { RIGHT_BASE: 100, SPEED_BONUS: 20, WRONG: -50, PER_FOOLED: 50, PUZZLE_RIGHT: 150, WC: 15000 } as const;

export const SPEED_FAST = 0.4;

export const GNAMES = ['Halo-halo','Taho','Isaw','Pandesal','Fishball','Turon','Balut','Mami','Sinigang','Kwek-kwek','Tokneneng','Lechon'] as const;
export const DIFF_LABELS = ['Madali','Medyo mahirap','Mahirap'] as const;

export const roomCh = (code: string) => `room-${code}`;
export const grpCh = (code: string, g: number) => `grp-${code}-${g}`;
export const pCh = (pid: string) => `p-${pid}`;

export type TopRow = [slot: Slot, total: number];

// ---- events (payloads use slot numbers) ----
export interface EvYou { slot: Slot; g: number }
export interface EvRole { r: number; role: Role }
export interface EvStart { nicks: string[]; grp: number[] }                 // index = slot
export interface EvRoundStart { r: number; t0: number; wr: number; wa: number; wm: number; wc: number }   // wr added (D36)
export interface EvOrder { r: number; order: Slot[] }
export interface EvLine { r: number; order: Slot[]; at: number }
export interface EvAccuseOpen { r: number; t0: number; dur: number }
export interface ResultPayload {
  r: number; s: number[]; d: number[]; top: TopRow[]; rk: number[]; mv: number[]; tot: number[];
}                                                                           // s[g] = Sumingit slot or -1
export interface EvPuzzleStart { p: number; t0: number; dur: number; wans: number }   // D13, D36
export interface PuzzlePayload { p: number; names: Slot[]; ops: Op[]; ask: Ask; opts: Slot[][] }
export interface PuzzleResultPayload {
  p: number; ans: number[]; d: number[]; top: TopRow[]; rk: number[]; mv: number[]; tot: number[];
}                                                                           // ans[g] = right option index
export interface EvChatToggle { on: boolean }
export interface EvGameBreak { next: 'puzzle' }
export interface EvChat { slot: Slot; text: string; id?: number }
export interface EvFinal { podium: TopRow[]; rk: number[]; tot: number[] }

export interface EvSync {                                                  // D5, D6, D22
  phase: Exclude<HostState['phase'], 'lobby'>; step: string; r: number; p: number; t0: number; dur: number;
  slot: Slot; g: number; nicks: string[]; grp: number[];
  role?: Role;                       // own role only
  wr?: number; wa?: number; wm?: number; wc?: number; wans?: number;
  order?: Slot[]; line?: { order: Slot[]; at: number };
  puzzle?: PuzzlePayload;            // never contains `right`
  result?: ResultPayload | PuzzleResultPayload;   // only when step === 'result'
  tot: number[]; rk: number[]; mv: number[]; chatOn: boolean; answered: boolean; serverNow: number;
  awaitingNextGame?: boolean;
  podium?: TopRow[];
}

export type EventMap = {
  you: EvYou; role: EvRole; sync: EvSync;
  start: EvStart; round_start: EvRoundStart; accuse_open: EvAccuseOpen; result: ResultPayload;
  puzzle_start: EvPuzzleStart; puzzle_result: PuzzleResultPayload; chat_toggle: EvChatToggle; final: EvFinal; game_break: EvGameBreak;
  order: EvOrder; line: EvLine; puzzle: PuzzlePayload; chat: EvChat;
};
