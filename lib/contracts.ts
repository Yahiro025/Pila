import type { Action, ActionRow, HostState, Slot } from './types';
import type { EventMap } from './protocol';
import type { Rng } from './rng';

export interface Clock {
  now(): number;                 // server-ms (Date.now() + offset in the real clock)
  sleep(ms: number): Promise<void>;
  scale(ms: number): number;     // ms * speed (D4)
}

export type BackendErrorCode =
  | 'no_room' | 'closed' | 'full' | 'bad_nick' | 'dup_nick'
  | 'no_player' | 'bad_kind' | 'too_big' | 'bad_key' | 'network';
export class BackendError extends Error {
  constructor(public code: BackendErrorCode, message?: string) { super(message ?? code); }
}

export interface PullResult {
  now: number;
  players: Array<{ pid: string; slot: Slot; nick: string }>;
  actions: ActionRow[];
}
export interface Backend {
  serverNow(): Promise<number>;
  createRoom(): Promise<{ code: string; hostKey: string }>;   // RPC keys are code / host_key
  joinRoom(code: string, pid: string, nick: string): Promise<Slot>;
  submitAction(pid: string, action: Action): Promise<void>;
  closeLobby(code: string, hostKey: string): Promise<void>;
  hostPull(code: string, hostKey: string, afterId: number): Promise<PullResult>;
  hostSave(code: string, hostKey: string, snap: HostState): Promise<void>;
  hostLoad(code: string, hostKey: string): Promise<HostState | null>;
}

/** Raw network sends used by SendQueue. Implementations must not pace. */
export interface RawHostTransport {
  room(event: string, payload: unknown): Promise<void>;
  group(g: number, event: string, payload: unknown): Promise<void>;
  priv(pid: string, event: string, payload: unknown): Promise<void>;
}

export interface Audience { players: number; groupSizes: number[] }

/** Paced sender the engine uses. Each call resolves with the server-ms the message actually went out, or rejects after retries (D43). */
export type Payload<T> = T | (() => T);
export interface HostSender {
  room<K extends keyof EventMap>(event: K, payload: Payload<EventMap[K]>): Promise<number>;
  group<K extends keyof EventMap>(g: number, event: K, payload: Payload<EventMap[K]>): Promise<number>;
  priv<K extends keyof EventMap>(pid: string, event: K, payload: Payload<EventMap[K]>): Promise<number>;
  setAudience(a: Audience): void;   // cost model input (D21)
  idle(): Promise<void>;
}

export type PlayerEventHandler = (event: string, payload: unknown) => void;
export interface PlayerTransport {
  joinRoom(code: string, on: PlayerEventHandler): Promise<void>;
  joinPrivate(pid: string, on: PlayerEventHandler): Promise<void>;
  joinGroup(code: string, g: number, on: PlayerEventHandler): Promise<void>;
  onStatus(cb: (s: 'ok' | 'down') => void): void;
  close(): void;
}

export interface EngineDeps {
  backend: Backend; send: HostSender; clock: Clock; rng: Rng;
  code: string; hostKey: string; speed: number;
}

export interface HostView {
  code: string; link: string;
  serverNow?: number;             // injected clock, for host deadline bars
  puzzle?: EventMap['puzzle'] & { t0: number; dur: number; wans: number }; // public example only, never the answer
  phase: HostState['phase']; step: string; r: number;
  paused: boolean; pauseRequested: boolean; chatOn: boolean;
  awaitingNext: boolean;         // additive: the break is on; the host starts the next game himself
  awaitingNextGame?: boolean;    // compatibility alias of `awaitingNext` (scripts/live-rehearsal.ts)
  timer: { t0: number; dur: number } | null;
  players: Array<{ slot: Slot; nick: string; g: number | null }>;
  groups: Array<{
    g: number; name: string; order: Slot[]; answered: number; of: number;
    correct?: number;              // available only on a result screen
    sumingit?: Slot | -1;            // ONLY present when step === 'result'
    cut?: boolean;                   // ONLY present when step === 'result'
  }>;
  answeredTotal: number; expectedTotal: number;
  top10: Array<{ slot: Slot; nick: string; group: number; total: number; rank: number; mv: number }>;
  podium?: Array<{ slot: Slot; nick: string; group: number; total: number }>;
  closing: boolean;                  // final step shows the closing lines
  exampleGroup: number;              // group the host animation follows (group of slot 0)
}

export interface Engine {
  onActions(rows: ActionRow[], players: PullResult['players']): void;
  pullAfter(): number;               // max(0, lastActionId - PACE.PULL_OVERLAP)  (D37)
  tick(): Promise<void>;             // loops until nothing is due (cap 50); safe every T.TICK_MS
  startGame(): Promise<void>;
  pause(): void; resume(): void; skip(): void; setChat(on: boolean): void;
  getView(): HostView;
  getState(): HostState;
  subscribe(fn: () => void): () => void;
}

/** Phase driver contract used by lib/engine/index.ts (Tasks 2.1 to 2.3). */
export interface EngineCtx {
  st: HostState; clock: Clock; send: HostSender; rng: Rng; speed: number;
  changed(): void;                   // notify UI and enqueue a host_save (serialized, D38)
  persist(): Promise<void>;          // await a host_save of the current state (used before sending a draw)
  slotOf(pid: string): Slot | undefined;
  pidOf(slot: Slot): string | undefined;
  critical<T>(fn: () => Promise<T>, fallback: () => T): Promise<T>;   // D43 retry wrapper for critical room sends
}
export interface Driver {
  /** Begin `step`. With restore=true: if st.sentStart is true do nothing; else redo only the opening sends from the saved draw (D38). */
  enter(ctx: EngineCtx, step: string, opts?: { restore?: boolean }): Promise<void>;
  /** Called once per pulled, de-duplicated row in id order. Must silently ignore invalid or stale rows ([RF4]). */
  onAction(ctx: EngineCtx, row: ActionRow): void;
  /** One transition at most per call. 'advanced' = a step changed; 'idle' = nothing due; 'done' = whole phase finished. */
  tick(ctx: EngineCtx): Promise<'idle' | 'advanced' | 'done'>;
  skip(ctx: EngineCtx): void;
}
