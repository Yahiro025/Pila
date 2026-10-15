import type { Clock, PlayerTransport, RawHostTransport } from '../../lib/contracts';
import type { EventMap } from '../../lib/protocol';

export type NetEvent = {
  at: number;
  kind: 'send' | 'deliver';
  channel: string;
  event: string;
  to?: string;
  payload: unknown;
};

export type NetHandler = (event: string, payload: unknown) => void;

function isGroupChannelFor(channel: string, g: number): boolean {
  const parts = channel.split('-');
  return parts.length === 3 && parts[0] === 'grp' && parts[2] === String(g);
}

export class FakeNetwork {
  events: NetEvent[] = [];
  private subs = new Map<string, Map<string, NetHandler>>();
  private drops = new Map<string, Map<string, number>>();
  private anonSeq = 0;

  constructor(private clock: Clock) {}

  subscribe(listenerId: string, channel: string, cb: NetHandler): void {
    let m = this.subs.get(channel);
    if (m === undefined) {
      m = new Map<string, NetHandler>();
      this.subs.set(channel, m);
    }
    m.set(listenerId, cb);
  }

  dropNext(listenerId: string, event: string, count?: number): void {
    const n = count ?? 1;
    let inner = this.drops.get(listenerId);
    if (inner === undefined) {
      inner = new Map<string, number>();
      this.drops.set(listenerId, inner);
    }
    inner.set(event, (inner.get(event) ?? 0) + n);
  }

  peakPerSecond(): number {
    let peak = 0;
    for (const e of this.events) {
      const t = e.at;
      let c = 0;
      for (const x of this.events) {
        if (x.at >= t && x.at < t + 1000) c++;
      }
      if (c > peak) peak = c;
    }
    return peak;
  }

  private deliver(to: string, channel: string, event: string, payload: unknown): void {
    const inner = this.drops.get(to);
    const remaining = inner?.get(event) ?? 0;
    if (remaining > 0) {
      inner?.set(event, remaining - 1);
      return;
    }
    this.events.push({ at: this.clock.now(), kind: 'deliver', channel, event, to, payload });
    const handler = this.subs.get(channel)?.get(to);
    if (handler !== undefined) handler(event, payload);
  }

  private emitHostRoom(event: string, payload: unknown): void {
    const at = this.clock.now();
    const targets = [...this.subs.keys()].filter((ch) => ch.startsWith('room-'));
    if (targets.length === 0) {
      this.events.push({ at, kind: 'send', channel: 'room', event, payload });
      return;
    }
    for (const channel of targets) {
      this.events.push({ at, kind: 'send', channel, event, payload });
      const listeners = this.subs.get(channel);
      if (listeners === undefined) continue;
      for (const listenerId of [...listeners.keys()]) {
        this.deliver(listenerId, channel, event, payload);
      }
    }
  }

  private emitHostGroup(g: number, event: string, payload: unknown): void {
    const at = this.clock.now();
    const targets = [...this.subs.keys()].filter((ch) => isGroupChannelFor(ch, g));
    if (targets.length === 0) {
      this.events.push({ at, kind: 'send', channel: `grp-?-${g}`, event, payload });
      return;
    }
    for (const channel of targets) {
      this.events.push({ at, kind: 'send', channel, event, payload });
      const listeners = this.subs.get(channel);
      if (listeners === undefined) continue;
      for (const listenerId of [...listeners.keys()]) {
        this.deliver(listenerId, channel, event, payload);
      }
    }
  }

  private emitHostPriv(pid: string, event: string, payload: unknown): void {
    const at = this.clock.now();
    const channel = `p-${pid}`;
    this.events.push({ at, kind: 'send', channel, event, payload });
    const listeners = this.subs.get(channel);
    if (listeners === undefined) return;
    for (const listenerId of [...listeners.keys()]) {
      this.deliver(listenerId, channel, event, payload);
    }
  }

  private emitChat(senderId: string, code: string, g: number, payload: EventMap['chat']): void {
    const at = this.clock.now();
    const channel = `grp-${code}-${g}`;
    this.events.push({ at, kind: 'send', channel, event: 'chat', payload });
    const listeners = this.subs.get(channel);
    if (listeners === undefined) return;
    for (const listenerId of [...listeners.keys()]) {
      if (listenerId === senderId) continue;
      this.deliver(listenerId, channel, 'chat', payload);
    }
  }

  hostTransport(): RawHostTransport {
    const net = this;
    return {
      async room(event: string, payload: unknown): Promise<void> {
        net.emitHostRoom(event, payload);
      },
      async group(g: number, event: string, payload: unknown): Promise<void> {
        net.emitHostGroup(g, event, payload);
      },
      async priv(pid: string, event: string, payload: unknown): Promise<void> {
        net.emitHostPriv(pid, event, payload);
      },
    };
  }

  playerTransport(listenerId?: string): PlayerTransport {
    const net = this;
    const id = listenerId ?? `anon-${net.anonSeq++}`;
    let statusCb: ((s: 'ok' | 'down') => void) | null = null;
    let closed = false;
    return {
      async joinRoom(code: string, on: (event: string, payload: unknown) => void): Promise<void> {
        if (closed) return;
        net.subscribe(id, `room-${code}`, on);
        if (statusCb !== null) statusCb('ok');
      },
      async joinPrivate(pid: string, on: (event: string, payload: unknown) => void): Promise<void> {
        if (closed) return;
        net.subscribe(id, `p-${pid}`, on);
        if (statusCb !== null) statusCb('ok');
      },
      async joinGroup(code: string, g: number, on: (event: string, payload: unknown) => void): Promise<void> {
        if (closed) return;
        net.subscribe(id, `grp-${code}-${g}`, on);
        if (statusCb !== null) statusCb('ok');
      },
      async sendChat(code: string, g: number, payload: EventMap['chat']): Promise<void> {
        if (closed) return;
        net.emitChat(id, code, g, payload);
      },
      onStatus(cb: (s: 'ok' | 'down') => void): void {
        statusCb = cb;
        if (!closed) cb('ok');
      },
      close(): void {
        closed = true;
        for (const [channel, m] of [...net.subs.entries()]) {
          m.delete(id);
          if (m.size === 0) net.subs.delete(channel);
        }
      },
    };
  }
}
