import type { Audience, Clock, HostSender, Payload, RawHostTransport } from './contracts';
import type { EventMap } from './protocol';
import { PACE } from './protocol';

const WINDOW_MS = 1000;

const DEFAULT_AUDIENCE: Audience = { players: 60, groupSizes: Array(12).fill(5) };

/**
 * Room messages that open a chat window (D1/D21, [RF5]). Client chat rides on the same second, so
 * the broadcast must be the only host event in it: these wait until the sliding window is empty.
 * Worst case then is one 61-event broadcast plus saturated chat (<= 30), under 100.
 */
const WINDOW_OPENER_EVENTS = new Set<string>(['accuse_open', 'puzzle_start']);

export function costOf(kind: 'room' | 'group' | 'priv', a: Audience, g?: number): number {
  if (kind === 'room') return 1 + a.players;
  if (kind === 'group') return 1 + (a.groupSizes[g ?? 0] ?? 0);
  return 2;
}

type Kind = 'room' | 'group' | 'priv';

interface Job {
  kind: Kind;
  g: number;
  pid: string;
  event: string;
  payload: unknown;
  resolve: (t: number) => void;
  reject: (e: unknown) => void;
}

export class SendQueue implements HostSender {
  private aud: Audience = DEFAULT_AUDIENCE;
  private readonly queue: Job[] = [];
  private running = false;
  private pending = 0;
  private readonly idleWaiters: Array<() => void> = [];
  private lastAny: number | null = null;
  private lastRoom: number | null = null;
  private hist: Array<{ at: number; cost: number }> = [];

  constructor(private readonly raw: RawHostTransport, private readonly clock: Clock) {}

  setAudience(a: Audience): void {
    this.aud = a;
  }

  room<K extends keyof EventMap>(event: K, payload: Payload<EventMap[K]>): Promise<number> {
    return this.enqueue({ kind: 'room', g: 0, pid: '', event, payload });
  }

  group<K extends keyof EventMap>(g: number, event: K, payload: Payload<EventMap[K]>): Promise<number> {
    return this.enqueue({ kind: 'group', g, pid: '', event, payload });
  }

  priv<K extends keyof EventMap>(pid: string, event: K, payload: Payload<EventMap[K]>): Promise<number> {
    return this.enqueue({ kind: 'priv', g: 0, pid, event, payload });
  }

  idle(): Promise<void> {
    if (this.pending === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  private enqueue(j: Omit<Job, 'resolve' | 'reject'>): Promise<number> {
    this.pending += 1;
    const p = new Promise<number>((resolve, reject) => {
      this.queue.push({ ...j, resolve, reject });
    });
    void this.pump();
    return p;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift();
        if (job === undefined) break;
        try {
          const at = await this.sendOne(job);
          job.resolve(at);
        } catch (e) {
          job.reject(e);
        } finally {
          this.pending -= 1;
          if (this.pending === 0) {
            const waiters = this.idleWaiters.splice(0, this.idleWaiters.length);
            for (const w of waiters) w();
          }
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async sendOne(job: Job): Promise<number> {
    const gap = job.kind === 'group' ? PACE.GROUP_GAP_MS : PACE.PRIVATE_GAP_MS;
    const cost = costOf(job.kind, this.aud, job.kind === 'group' ? job.g : undefined);
    for (;;) {
      const now = this.clock.now();
      this.hist = this.hist.filter((h) => h.at > now - WINDOW_MS);
      let wait = 0;
      if (this.lastAny !== null) wait = Math.max(wait, this.lastAny + gap - now);
      if (job.kind === 'room' && this.lastRoom !== null) {
        wait = Math.max(wait, this.lastRoom + PACE.ROOM_GAP_MS - now);
      }
      const inWindow = this.hist.reduce((s, h) => s + h.cost, 0);
      if (inWindow + cost > PACE.BUDGET_EVENTS_PER_S && this.hist.length > 0) {
        const oldest = this.hist[0];
        if (oldest !== undefined) wait = Math.max(wait, oldest.at + WINDOW_MS - now);
      }
      if (job.kind === 'room' && WINDOW_OPENER_EVENTS.has(job.event) && this.hist.length > 0) {
        // [RF5] an empty sliding window: this broadcast owns its second (chat opens right after it).
        const oldest = this.hist[0];
        if (oldest !== undefined) wait = Math.max(wait, oldest.at + WINDOW_MS - now);
      }
      if (wait <= 0) break;
      await this.clock.sleep(wait);
    }
    const value: unknown =
      typeof job.payload === 'function' ? (job.payload as () => unknown)() : job.payload;
    let attempt = 0;
    for (;;) {
      try {
        if (job.kind === 'room') await this.raw.room(job.event, value);
        else if (job.kind === 'group') await this.raw.group(job.g, job.event, value);
        else await this.raw.priv(job.pid, job.event, value);
        break;
      } catch (e) {
        attempt += 1;
        if (attempt > PACE.SEND_RETRIES) throw e;
        await this.clock.sleep(PACE.SEND_RETRY_MS);
      }
    }
    const at = this.clock.now();
    this.lastAny = at;
    if (job.kind === 'room') this.lastRoom = at;
    this.hist.push({ at, cost });
    return at;
  }
}
