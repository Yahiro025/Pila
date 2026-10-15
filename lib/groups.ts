import { shuffle, pick } from './rng';
import type { Rng } from './rng';
import type { Slot } from './types';

export function groupCount(n: number): number {
  return Math.max(2, Math.round(n / 5));
}

export function assignGroups(slots: Slot[]): { grp: number[]; members: Slot[][] } {
  const G = groupCount(slots.length);
  const members: Slot[][] = Array.from({ length: G }, () => []);
  for (const s of slots) {
    members[s % G]!.push(s);
  }
  for (const m of members) {
    m.sort((a, b) => a - b);
  }
  let grp: number[] = [];
  if (slots.length > 0) {
    const max = slots.reduce((a, b) => (a > b ? a : b), slots[0] as number);
    grp = new Array<number>(max + 1);
    for (const s of slots) {
      grp[s] = s % G;
    }
  }
  return { grp, members };
}

export function pickFairRound(rng: Rng): number {
  return Math.floor(rng() * 3);
}

export function drawRound(a: {
  members: Slot[][];
  fair: boolean;
  used: Slot[];
  rng: Rng;
}): { sumingit: Array<Slot | -1>; order: Slot[][]; used: Slot[] } {
  const { members, fair, used, rng } = a;
  const order: Slot[][] = members.map((m) => shuffle(m, rng));
  if (fair) {
    return { sumingit: members.map(() => -1 as const), order, used: [...used] };
  }
  const usedSet = new Set<Slot>(used);
  const sumingit: Array<Slot | -1> = [];
  const nextUsed: Slot[] = [...used];
  for (let g = 0; g < members.length; g++) {
    const m = members[g] as Slot[];
    const ord = order[g] as Slot[];
    let candidates = m.filter((s) => !usedSet.has(s));
    if (candidates.length === 0) {
      candidates = [...m];
    }
    const chosen = pick(candidates, rng);
    const idx = ord.indexOf(chosen);
    // A two-player group has only one legal cut position: Sumingit must
    // start at index 1 so the engine can accept a move to the front.
    if (ord.length === 2 && idx === 0) {
      const tmp = ord[0] as Slot;
      ord[0] = ord[1] as Slot;
      ord[1] = tmp;
    } else if (idx < 2 && ord.length >= 3) {
      const j = 2 + Math.floor(rng() * (ord.length - 2));
      const tmp = ord[idx] as Slot;
      ord[idx] = ord[j] as Slot;
      ord[j] = tmp;
    }
    sumingit.push(chosen);
    nextUsed.push(chosen);
    usedSet.add(chosen);
  }
  return { sumingit, order, used: nextUsed };
}
