import { rankSlots } from './rank';
import type { Slot } from './types';

export interface RankCardData {
  rank: number;
  total: number;
  move: number;
  myScore: number;
  top3: Array<{ slot: Slot; total: number }>;
  gap: { lead: boolean; by: number; slot: Slot; rank: number } | null;
}

export function buildRankCard(tot: number[], mv: number[], mySlot: Slot): RankCardData {
  const { rk, order } = rankSlots(tot);
  const rank = rk[mySlot] ?? 1;
  const myScore = tot[mySlot] ?? 0;
  const move = mv[mySlot] ?? 0;
  const top3 = order.slice(0, 3).map((slot) => ({ slot, total: tot[slot] ?? 0 }));
  let gap: RankCardData['gap'] = null;
  if (tot.length > 1) {
    const idx = order.indexOf(mySlot);
    if (rank === 1) {
      const nextIdx = idx + 1 < order.length ? idx + 1 : idx - 1;
      const next = order[nextIdx] as Slot;
      gap = { lead: true, by: myScore - (tot[next] ?? 0), slot: next, rank: rk[next] ?? 1 };
    } else {
      const prev = order[idx - 1] as Slot;
      gap = { lead: false, by: (tot[prev] ?? 0) - myScore, slot: prev, rank: rk[prev] ?? 1 };
    }
  }
  return { rank, total: tot.length, move, myScore, top3, gap };
}
