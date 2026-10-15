// Chat send rules (D1) and the saturated-chat load model [RF5].
// Pure module: no clock reads, no timers, no randomness of its own.
// Seeded observation latency for simulateChat comes from mulberry32 via the seed parameter.
import { PACE } from './protocol';
import { mulberry32 } from './rng';

export interface CanSendArgs {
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

export interface CanSendResult {
  ok: boolean;
  text: string;
  reason?: ChatRefusal;
}

// D1 group stagger: at window open each group is treated as if it last spoke
// at openAt - GROUP_GAP + (g % 12) * STAGGER, so saturated groups send
// 250 ms apart instead of all at once.
function staggerBase(openAt: number, g: number): number {
  return openAt - PACE.CHAT_GROUP_GAP_MS + (g % 12) * PACE.CHAT_GROUP_STAGGER_MS;
}

export function canSend(a: CanSendArgs): CanSendResult {
  const text = a.text.trim().slice(0, PACE.CHAT_MAX);   // demo sendChat parity
  if (!a.live) return { ok: false, text, reason: 'closed' };
  if (!a.hostOn) return { ok: false, text, reason: 'off' };
  if (text.length === 0) return { ok: false, text, reason: 'empty' };
  if (a.now - a.lastSelf < PACE.CHAT_COOLDOWN_MS) return { ok: false, text, reason: 'self' };
  const effLastGroup = Math.max(a.lastGroup, staggerBase(a.openAt, a.g));
  if (a.now - effLastGroup < PACE.CHAT_GROUP_GAP_MS) return { ok: false, text, reason: 'group' };
  if (!(a.now < a.closesAt - PACE.CHAT_CLOSE_LEAD_MS)) return { ok: false, text, reason: 'lead' };
  return { ok: true, text };
}

export interface SimulateChatArgs {
  groupSizes: number[];
  windowMs: number;
  seed: number;
}

// Saturated chat: every player of every group sends as soon as canSend
// allows, seeing group messages with a few ms of seeded observation latency.
// Returns the peak events in any 1 s window; one message costs its group
// size (1 send + members - 1 deliveries; the host is send-only, D34).
export function simulateChat(a: SimulateChatArgs): number {
  const rng = mulberry32(a.seed);
  const openAt = 0;
  const closesAt = openAt + a.windowMs;
  const deadline = closesAt - PACE.CHAT_CLOSE_LEAD_MS;
  const last: number[] = a.groupSizes.map(() => Number.NEGATIVE_INFINITY);
  const self: number[][] = a.groupSizes.map((size) => {
    const arr: number[] = [];
    for (let m = 0; m < size; m++) arr.push(Number.NEGATIVE_INFINITY);
    return arr;
  });
  const sends: Array<{ t: number; cost: number }> = [];
  for (let now = openAt; now < deadline; now += 5) {
    for (let g = 0; g < a.groupSizes.length; g++) {
      const size = a.groupSizes[g]!;
      for (let m = 0; m < size; m++) {
        const observed = last[g]! + Math.floor(rng() * 5);
        const r = canSend({
          live: true, hostOn: true, text: 'x', now,
          lastSelf: self[g]![m]!, lastGroup: observed,
          openAt, closesAt, g,
        });
        if (r.ok) {
          self[g]![m] = now;
          last[g] = now;
          sends.push({ t: now, cost: size });
          break;
        }
      }
    }
  }
  let peak = 0;
  for (let i = 0; i < sends.length; i++) {
    const t0 = sends[i]!.t;
    let sum = 0;
    for (let j = i; j < sends.length && sends[j]!.t < t0 + 1000; j++) sum += sends[j]!.cost;
    if (sum > peak) peak = sum;
  }
  return peak;
}
