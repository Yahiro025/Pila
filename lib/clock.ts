import type { Backend, Clock } from './contracts';
import { SPEED_FAST } from './protocol';

export function speedFor(pathname: string, search: string): number {
  if (pathname !== '/host') return 1;
  const q = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(q);
  return params.get('fast') === '1' ? SPEED_FAST : 1;
}

export class RealClock implements Clock {
  constructor(
    private offset: number,
    private speed: number = 1,
  ) {}

  now(): number {
    return Date.now() + this.offset;
  }

  scale(ms: number): number {
    return ms * this.speed;
  }

  sleep(ms: number): Promise<void> {
    const wait = Math.max(0, ms);
    return new Promise<void>((resolve) => {
      setTimeout(resolve, wait);
    });
  }

  static async measure(backend: Backend, speed = 1): Promise<RealClock> {
    let bestOffset = 0;
    let bestElapsed = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 3; i++) {
      const start = Date.now();
      const serverNow = await backend.serverNow();
      const end = Date.now();
      const elapsed = end - start;
      if (elapsed < bestElapsed) {
        bestElapsed = elapsed;
        // The exchange midpoint, as scripts/bots.mjs does: charging the whole response leg
        // to the offset would leave the phone 50-300 ms behind, so step boundaries, timer
        // bars and chat gating run late and a tap at a deadline can be dropped.
        bestOffset = serverNow - (start + end) / 2;
      }
    }
    return new RealClock(bestOffset, speed);
  }
}
