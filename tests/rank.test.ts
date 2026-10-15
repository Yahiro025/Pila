import test from 'node:test';
import assert from 'node:assert/strict';
import { rankSlots, rankMoves, topN } from '../lib/rank';

test('shared ranks 1,2,2,4', () => {
  const { rk, order } = rankSlots([300, 200, 200, 100]);
  assert.deepEqual(rk, [1, 2, 2, 4]); assert.deepEqual(order, [0, 1, 2, 3]);
});
test('tie-break is lower slot first in order, shared displayed rank', () => {
  const { rk, order } = rankSlots([100, 300, 300, 100]);
  assert.deepEqual(order, [1, 2, 0, 3]); assert.deepEqual(rk, [3, 1, 1, 3]);
});
test('all zero => everyone rank 1', () => { assert.deepEqual(rankSlots([0, 0, 0]).rk, [1, 1, 1]); });
test('moves: positive means up', () => { assert.deepEqual(rankMoves([1, 2, 3], [2, 1, 3]), [-1, 1, 0]); });
test('first result has no previous ranking (D10)', () => { assert.deepEqual(rankMoves([], [1, 2, 3]), [0, 0, 0]); });
test('topN returns [slot,total] best first', () => { assert.deepEqual(topN([10, 50, 30], 2), [[1, 50], [2, 30]]); });
test('60 players: ranks within 1..60', () => {
  const totals = Array.from({ length: 60 }, (_, i) => ((i * 37) % 11) * 10);
  assert.ok(rankSlots(totals).rk.every((x) => x >= 1 && x <= 60));
});
