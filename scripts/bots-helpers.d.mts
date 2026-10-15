// Types for scripts/bots-helpers.mjs so tests/bots-selfcheck.test.ts type-checks.
export declare const CHAT_COOLDOWN_MS: 6000;
export declare const CHAT_GROUP_GAP_MS: 3000;
export declare const CHAT_GROUP_STAGGER_MS: 250;
export declare const CHAT_CLOSE_LEAD_MS: 1500;
export declare const CHAT_MAX: 80;
export declare const ACCUSE_NONE_PROB: 0.2;

export interface BucketCounter {
  add(at: number): void;
  count(): number;
  peak(): number;
}
export declare function bucketCounter(): BucketCounter;

export type RngFn = () => number;
export declare function pickAccuse(
  nicks: readonly string[],
  grp: readonly number[],
  slot: number,
  g: number,
  rng: RngFn,
): number;
export declare function answerDelayMs(now: number, opensAt: number, rng: RngFn): number;

export interface ParsedArgs {
  code: string | undefined;
  n: number | undefined;
  dry: boolean;
}
export declare function parseArgs(argv: readonly string[]): ParsedArgs;

export interface ChatAllowedArgs {
  live: boolean;
  hostOn: boolean;
  text: string;
  now: number;
  lastSelf: number;
  lastGroup: number;
  openAt: number;
  closesAt: number;
  g: number;
}
export type ChatRefusal = 'closed' | 'off' | 'empty' | 'self' | 'group' | 'lead';
export interface ChatAllowedResult {
  ok: boolean;
  text: string;
  reason?: ChatRefusal;
}
export declare function chatAllowed(a: ChatAllowedArgs): ChatAllowedResult;
