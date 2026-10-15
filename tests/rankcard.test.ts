import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRankCard } from '../lib/rankcard';

const tot = [300, 200, 200, 100];
const mv = [0, 0, 0, 0];
test('leader: lead of 100 over slot 1', () => {
  const c = buildRankCard(tot, mv, 0);
  assert.equal(c.rank, 1); assert.deepEqual(c.gap, { lead: true, by: 100, slot: 1, rank: 2 });
});
test('tied with the player ahead: by 0', () => { assert.deepEqual(buildRankCard(tot, mv, 2).gap, { lead: false, by: 0, slot: 1, rank: 2 }); });
test('behind: 100 points to slot 2', () => { assert.deepEqual(buildRankCard(tot, mv, 3).gap, { lead: false, by: 100, slot: 2, rank: 2 }); });
test('single player has no gap', () => { assert.equal(buildRankCard([50], [0], 0).gap, null); });
test('two leaders on equal totals: lead with by 0', () => { assert.deepEqual(buildRankCard([100, 100], [0, 0], 0).gap, { lead: true, by: 0, slot: 1, rank: 1 }); });
test('top3 is best first, at most 3, and move comes from mv', () => {
  const c = buildRankCard(tot, [0, 0, 2, -1], 3);
  assert.deepEqual(c.top3.map((x) => x.slot), [0, 1, 2]);
  assert.equal(c.move, -1); assert.equal(c.total, 4); assert.equal(c.myScore, 100);
});
test('[RF1] 4 players only: top3 has 3 entries; 2 players: 2 entries', () => {
  assert.equal(buildRankCard([5, 4], [0, 0], 1).top3.length, 2);
});
