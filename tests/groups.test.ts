import test from 'node:test';
import assert from 'node:assert/strict';
import { groupCount, assignGroups, pickFairRound, drawRound } from '../lib/groups';
import { mulberry32 } from '../lib/rng';

const slots = (n: number) => Array.from({ length: n }, (_, i) => i);

test('groupCount', () => {
  assert.equal(groupCount(10), 2); assert.equal(groupCount(12), 2); assert.equal(groupCount(13), 3);
  assert.equal(groupCount(60), 12); assert.equal(groupCount(6), 2); assert.equal(groupCount(7), 2);
});
test('[RF1] sizes are 4..6 for every N in 10..60 (D3)', () => {
  for (let n = 10; n <= 60; n++) {
    const { members } = assignGroups(slots(n));
    for (const m of members) assert.ok(m.length >= 4 && m.length <= 6, `N=${n} size=${m.length}`);
    assert.equal(members.flat().length, n);
  }
});
test('[RF1] sizes 3..5 for N 6..9 (MIN_PLAYERS lowered)', () => {
  for (let n = 6; n <= 9; n++) {
    for (const m of assignGroups(slots(n)).members) assert.ok(m.length >= 3 && m.length <= 5);
  }
});
test('group = slot % G', () => {
  const { grp } = assignGroups(slots(23)); const G = groupCount(23);
  grp.forEach((g, s) => assert.equal(g, s % G));
});
test('pickFairRound covers 0..2', () => {
  const rng = mulberry32(1); const seen = new Set<number>();
  for (let i = 0; i < 200; i++) seen.add(pickFairRound(rng));
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
});
test('fair round has no Sumingit and leaves used untouched', () => {
  const { members } = assignGroups(slots(20));
  const r = drawRound({ members, fair: true, used: [], rng: mulberry32(2) });
  assert.ok(r.sumingit.every((s) => s === -1)); assert.deepEqual(r.used, []);
});
test('[RF1] 800 draws: order is a permutation, Sumingit in group, index >= 2, no repeat across two rounds', () => {
  for (const n of [10, 11, 13, 14, 17, 22, 57, 60]) {
    for (let seed = 0; seed < 100; seed++) {
      const rng = mulberry32(seed * 7919 + n);
      const { members } = assignGroups(slots(n));
      const r1 = drawRound({ members, fair: false, used: [], rng });
      const r2 = drawRound({ members, fair: false, used: r1.used, rng });
      members.forEach((m, g) => {
        for (const r of [r1, r2]) {
          assert.deepEqual([...r.order[g]!].sort((a, b) => a - b), m);
          const s = r.sumingit[g]!; assert.ok(m.includes(s)); assert.ok(r.order[g]!.indexOf(s) >= 2);
        }
        assert.notEqual(r1.sumingit[g], r2.sumingit[g]);
      });
    }
  }
});
test('repeat only when no unused member is left', () => {
  const r = drawRound({ members: [[0, 1, 2]], fair: false, used: [0, 1, 2], rng: mulberry32(3) });
  assert.ok([0, 1, 2].includes(r.sumingit[0] as number));
});
test('drawRound does not mutate its inputs', () => {
  const members = assignGroups(slots(10)).members; const used = [3];
  const snap = JSON.stringify({ members, used });
  drawRound({ members, fair: false, used, rng: mulberry32(4) });
  assert.equal(JSON.stringify({ members, used }), snap);
});
test('[RF1] 7-member group: permutation, Sumingit index >= 2, no repeat across two rounds, inputs unmutated', () => {
  for (let seed = 0; seed < 50; seed++) {
    const rng = mulberry32(seed * 7919 + 7);
    const members = [[0, 1, 2, 3, 4, 5, 6]];
    const used: number[] = [];
    const snap = JSON.stringify({ members, used });
    const r1 = drawRound({ members, fair: false, used, rng });
    const r2 = drawRound({ members, fair: false, used: r1.used, rng });
    for (const r of [r1, r2]) {
      assert.deepEqual([...r.order[0]!].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6]);
      const s = r.sumingit[0]!;
      assert.ok([0, 1, 2, 3, 4, 5, 6].includes(s as number));
      assert.ok(r.order[0]!.indexOf(s) >= 2);
    }
    assert.notEqual(r1.sumingit[0], r2.sumingit[0]);
    assert.equal(JSON.stringify({ members, used }), snap);
  }
});
