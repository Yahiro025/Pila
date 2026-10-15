import { SCORE } from './protocol';
import type { RoundGroup, Slot } from './types';

export function scoreRound(g: RoundGroup): Record<Slot, number> {
  const right: Slot | -1 = g.cutAt !== null && g.sumingit !== -1 ? g.sumingit : -1;
  const d: Record<Slot, number> = {};
  const isSumingit = (s: Slot): boolean => g.sumingit !== -1 && s === g.sumingit;
  const inspectors = g.members.filter((m) => !isSumingit(m));
  for (const s of inspectors) {
    const entry = g.accuse[s];
    if (entry === undefined) {
      d[s] = 0;
    } else if (entry.pick === right) {
      const t = Math.max(0, entry.t);
      d[s] = SCORE.RIGHT_BASE + Math.round(SCORE.SPEED_BONUS * Math.max(0, 1 - t / SCORE.WC));
    } else {
      d[s] = SCORE.WRONG;
    }
  }
  if (g.sumingit !== -1) {
    let fooled = 0;
    for (const s of inspectors) {
      const entry = g.accuse[s];
      if (entry === undefined || entry.pick !== right) fooled += 1;
    }
    d[g.sumingit] = SCORE.PER_FOOLED * fooled;
  }
  return d;
}

export function scorePuzzle(
  members: Slot[],
  right: number,
  picks: Record<Slot, number | undefined>,
): Record<Slot, number> {
  const d: Record<Slot, number> = {};
  for (const s of members) {
    d[s] = picks[s] === right ? SCORE.PUZZLE_RIGHT : 0;
  }
  return d;
}
