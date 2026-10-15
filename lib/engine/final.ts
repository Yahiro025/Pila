import { rankSlots, topN } from '../rank';
import type { EvFinal } from '../protocol';
import type { Driver, EngineCtx } from '../contracts';

export const finalDriver: Driver = {
  async enter(ctx: EngineCtx, step: string, opts?: { restore?: boolean }): Promise<void> {
    const st = ctx.st;
    if ((opts?.restore ?? false) && st.sentStart) return;
    st.phase = 'final';
    st.step = step;
    const ranked = rankSlots(st.score);
    const rk = ranked.rk;
    const payload: EvFinal = { podium: topN(st.score, 3), rk: rk.slice(), tot: st.score.slice() };
    await ctx.critical(() => ctx.send.room('final', payload), () => ctx.clock.now());
    st.sentStart = true;
    ctx.changed();
  },
  onAction(): void {
  },
  async tick(): Promise<'idle' | 'advanced' | 'done'> {
    return 'idle';
  },
  skip(): void {
  },
};
