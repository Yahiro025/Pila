import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type {
  PlayerEventHandler,
  PlayerTransport,
  RawHostTransport,
} from './contracts';
import { grpCh, pCh, PACE, roomCh } from './protocol';

// REST broadcast finding (2026-10-15, Supabase docs: Realtime limits,
// Realtime settings, Broadcast guide):
// No separate REST req/s quota is published. Broadcast REST shares the Realtime
// "Max events per second" budget (Free: 100 events/s, rolling 60 s average;
// REST 429s carry x-rate-limit headers). 100 events/s is above the 45 req/s
// threshold, so group + private sends stay on the REST path.
// Choice (D34): the host is FULLY send-only and subscribes to nothing.
// Room, group and priv ALL go via the REST path: httpSend when present in the
// installed version, else send on an unsubscribed channel (SPEC section 4).
// Verified installed typings:
// - node_modules/@supabase/supabase-js/dist/index.d.mts:757
//   channel(name: string, opts?: RealtimeChannelOptions): RealtimeChannel;
// - node_modules/@supabase/realtime-js/dist/main/RealtimeChannel.d.ts:324
//   subscribe(callback?: (status: REALTIME_SUBSCRIBE_STATES, err?: Error) => void, timeout?: number): RealtimeChannel;
// - node_modules/@supabase/realtime-js/dist/main/RealtimeChannel.d.ts:511
//   httpSend(event: string, payload: any, opts?: { timeout?: number }): Promise<{ success: true } | { success: false; status: number; error: string }>;
// - node_modules/@supabase/realtime-js/dist/main/RealtimeChannel.d.ts:568
//   send(args: { type: 'broadcast' | 'presence' | 'postgres_changes'; event: string; payload?: any; [key: string]: any }, opts?: { [key: string]: any }): Promise<RealtimeChannelSendResponse>;
// - node_modules/@supabase/realtime-js/dist/main/RealtimeChannel.d.ts:230 REALTIME_SUBSCRIBE_STATES SUBSCRIBED|TIMED_OUT|CLOSED|CHANNEL_ERROR (wildcard '*' broadcast filter supported, _on match at RealtimeChannel.js:714).
export const PRIVATE_VIA = 'rest' as const;

function jitterDelayMs(): number {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  const v = buf[0] ?? 0;
  return v % (PACE.JOIN_JITTER_MS + 1);
}

function jitterWait(): Promise<void> {
  const ms = jitterDelayMs();
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function createHostTransport(
  client: SupabaseClient,
  code: string,
): RawHostTransport & { close(): void } {
  const restChannels = new Map<string, RealtimeChannel>();

  function restChannel(topic: string): RealtimeChannel {
    const existing = restChannels.get(topic);
    if (existing) return existing;
    const ch: RealtimeChannel = client.channel(topic);
    restChannels.set(topic, ch);
    return ch;
  }

  async function restSend(topic: string, event: string, payload: unknown): Promise<void> {
    const ch = restChannel(topic);
    if (typeof ch.httpSend === 'function') {
      const res = await ch.httpSend(event, payload);
      if (!res.success) {
        throw new Error(`REST broadcast failed: ${res.status} ${res.error}`);
      }
    } else {
      const res = await ch.send({ type: 'broadcast', event, payload });
      if (res !== 'ok') throw new Error(`REST fallback send failed: ${res}`);
    }
  }

  return {
    async room(event: string, payload: unknown): Promise<void> {
      await restSend(roomCh(code), event, payload);
    },
    async group(g: number, event: string, payload: unknown): Promise<void> {
      await restSend(grpCh(code, g), event, payload);
    },
    async priv(pid: string, event: string, payload: unknown): Promise<void> {
      await restSend(pCh(pid), event, payload);
    },
    close(): void {
      for (const ch of restChannels.values()) {
        try {
          const p = client.removeChannel(ch);
          p.catch(() => undefined);
        } catch {
          // ignore sync teardown errors
        }
      }
      restChannels.clear();
    },
  };
}

export function createPlayerTransport(client: SupabaseClient): PlayerTransport {
  const channels = new Map<string, RealtimeChannel>();
  const statuses = new Map<string, string>();
  const pending = new Map<string, Promise<void>>();
  let statusCb: ((s: 'ok' | 'down') => void) | null = null;
  let lastStatus: 'ok' | 'down' | null = null;

  function emitStatus(): void {
    if (!statusCb) return;
    let down = false;
    for (const s of statuses.values()) {
      if (s === 'CLOSED' || s === 'CHANNEL_ERROR') down = true;
    }
    let allSub = channels.size > 0;
    for (const s of statuses.values()) {
      if (s !== 'SUBSCRIBED') allSub = false;
    }
    const next: 'ok' | 'down' | null = down ? 'down' : allSub ? 'ok' : null;
    if (next && next !== lastStatus) {
      lastStatus = next;
      statusCb(next);
    }
  }

  function track(topic: string, ch: RealtimeChannel, on: PlayerEventHandler): Promise<void> {
    ch.on('broadcast', { event: '*' }, (msg) => {
      const m = msg as unknown as { event: string; payload: unknown };
      if (typeof m.event === 'string') {
        on(m.event, m.payload);
      }
    });
    return new Promise<void>((resolve, reject) => {
      ch.subscribe((status) => {
        statuses.set(topic, status);
        emitStatus();
        if (status === 'SUBSCRIBED') resolve();
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          reject(new Error(`join failed: ${status}`));
        }
      });
    });
  }

  async function establish(topic: string, on: PlayerEventHandler): Promise<void> {
    await jitterWait();
    const ch: RealtimeChannel = client.channel(topic);
    channels.set(topic, ch);
    statuses.set(topic, 'joining');
    await track(topic, ch, on);
  }

  async function joinTopic(topic: string, on: PlayerEventHandler): Promise<void> {
    const existing = channels.get(topic);
    if (existing !== undefined) {
      if (statuses.get(topic) === 'SUBSCRIBED') return;
      const inFlight = pending.get(topic);
      if (inFlight !== undefined) return inFlight;
      // Not subscribed and not joining: the channel is dead. Drop it before a new one is created,
      // otherwise its handler keeps firing and chat/sys lines are appended twice.
      channels.delete(topic);
      statuses.delete(topic);
      try {
        await client.removeChannel(existing);
      } catch {
        // The old channel is already gone; a failed teardown must not block the rejoin.
      }
    }
    const started = pending.get(topic);
    if (started !== undefined) return started;
    const joining = establish(topic, on);
    pending.set(topic, joining);
    try {
      await joining;
    } finally {
      if (pending.get(topic) === joining) pending.delete(topic);
    }
  }

  return {
    async joinRoom(code: string, on: PlayerEventHandler): Promise<void> {
      await joinTopic(roomCh(code), on);
    },
    async joinPrivate(pid: string, on: PlayerEventHandler): Promise<void> {
      await joinTopic(pCh(pid), on);
    },
    async joinGroup(code: string, g: number, on: PlayerEventHandler): Promise<void> {
      await joinTopic(grpCh(code, g), on);
    },
    async sendChat(code: string, g: number, payload: { slot: number; text: string }): Promise<void> {
      const topic = grpCh(code, g);
      let ch = channels.get(topic);
      if (!ch) {
        ch = client.channel(topic);
        channels.set(topic, ch);
      }
      const res = await ch.send({ type: 'broadcast', event: 'chat', payload });
      if (res !== 'ok') throw new Error(`chat send failed: ${res}`);
    },
    onStatus(cb: (s: 'ok' | 'down') => void): void {
      statusCb = cb;
      emitStatus();
    },
    close(): void {
      for (const ch of channels.values()) {
        try {
          const p = client.removeChannel(ch);
          p.catch(() => undefined);
        } catch {
          // ignore sync teardown errors
        }
      }
      channels.clear();
      statuses.clear();
      pending.clear();
      statusCb = null;
      lastStatus = null;
    },
  };
}
