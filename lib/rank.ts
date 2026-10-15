import type { Slot } from './types';

export function rankSlots(totals: number[]): { rk: number[]; order: Slot[] } {
  const order: Slot[] = totals.map((_, slot) => slot).sort((a, b) => {
    const diff = (totals[b] ?? 0) - (totals[a] ?? 0);
    return diff !== 0 ? diff : a - b;
  });
  const rk: number[] = new Array<number>(totals.length);
  for (let i = 0; i < order.length; i++) {
    const slot = order[i] as Slot;
    if (i > 0) {
      const prev = order[i - 1] as Slot;
      if ((totals[slot] ?? 0) === (totals[prev] ?? 0)) {
        rk[slot] = rk[prev] as number;
        continue;
      }
    }
    rk[slot] = i + 1;
  }
  return { rk, order };
}

export function rankMoves(prevRank: number[], rk: number[]): number[] {
  if (prevRank.length === 0) return rk.map(() => 0);
  return rk.map((r, i) => {
    const p = prevRank[i];
    return (p === undefined ? r : p) - r;
  });
}

export function topN(totals: number[], n: number): Array<[Slot, number]> {
  const { order } = rankSlots(totals);
  return order.slice(0, Math.max(0, n)).map((slot) => [slot, totals[slot] ?? 0] as [Slot, number]);
}
