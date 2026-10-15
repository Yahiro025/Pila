import type { Clock } from '../../lib/contracts';

export class FakeClock implements Clock {
  private t: number;
  private sleepers: Array<{ due: number; seq: number; resolve: () => void }> = [];
  private seq = 0;
  constructor(start = 1_000_000, private speed = 1) { this.t = start; }
  now() { return this.t; }
  scale(ms: number) { return ms * this.speed; }
  sleep(ms: number) {
    return new Promise<void>((resolve) => { this.sleepers.push({ due: this.t + Math.max(0, ms), seq: this.seq++, resolve }); });
  }
  async advance(ms: number) {
    const target = this.t + ms;
    for (;;) {
      await new Promise<void>((r) => setImmediate(r));
      const due = this.sleepers.filter((s) => s.due <= target).sort((a, b) => a.due - b.due || a.seq - b.seq)[0];
      if (!due) break;
      this.sleepers = this.sleepers.filter((s) => s !== due);
      this.t = Math.max(this.t, due.due);
      due.resolve();
    }
    await new Promise<void>((r) => setImmediate(r));
    this.t = target;
  }
}
