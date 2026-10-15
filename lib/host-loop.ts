import type { Backend, Clock, Engine } from './contracts';
import { PACE, T } from './protocol';

export interface LoopDeps {
  engine: Engine;
  backend: Backend;
  code: string;
  hostKey: string;
  clock: Clock;
  onError(e: unknown): void;
  onPulse?(): void;
}

export function startHostLoops(d: LoopDeps): () => void {
  let stopped = false;
  let pulling = false;
  let ticking = false;

  const poll = async (): Promise<void> => {
    if (stopped || pulling) return;
    pulling = true;
    try {
      const result = await d.backend.hostPull(d.code, d.hostKey, d.engine.pullAfter());
      if (!stopped) d.engine.onActions(result.actions, result.players);
    } catch (error) {
      if (!stopped) d.onError(error);
    } finally {
      pulling = false;
    }
  };

  const tick = async (): Promise<void> => {
    if (stopped || ticking) return;
    ticking = true;
    try {
      await d.engine.tick();
    } catch (error) {
      if (!stopped) d.onError(error);
    } finally {
      ticking = false;
      if (!stopped) d.onPulse?.();
    }
  };

  const run = async (period: number, action: () => Promise<void>): Promise<void> => {
    while (!stopped) {
      await d.clock.sleep(period);
      if (stopped) return;
      await action();
    }
  };

  void run(PACE.HOST_POLL_MS, poll);
  void run(T.TICK_MS, tick);
  return () => { stopped = true; };
}
