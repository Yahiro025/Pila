import type { FakeNetwork, NetEvent } from './fake-network';

export class Recorder {
  constructor(private net: FakeNetwork) {}

  before(eventName: string): NetEvent[] {
    const idx = this.net.events.findIndex((e) => e.event === eventName);
    if (idx === -1) return [...this.net.events];
    return this.net.events.slice(0, idx);
  }

  forChannel(prefix: string): NetEvent[] {
    return this.net.events.filter((e) => e.channel.startsWith(prefix));
  }

  payloadsOf(event: string): unknown[] {
    return this.net.events.filter((e) => e.event === event).map((e) => e.payload);
  }
}
