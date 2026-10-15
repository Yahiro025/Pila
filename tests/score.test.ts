import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreRound, scorePuzzle } from '../lib/score';
import type { RoundGroup } from '../lib/types';

const base = (o: Partial<RoundGroup> = {}): RoundGroup => ({
  g: 0, members: [0, 1, 2, 3, 4], sumingit: 2, order: [0, 1, 2, 3, 4], after: [0, 2, 1, 3, 4],
  cutAt: 1, cutTime: 0, accuse: {}, ...o,
});

test('right and fast = 120', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: 0 } } }))[0], 120); });
test('right at the limit = 100', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: 15000 } } }))[0], 100); });
test('right at 7500 ms = 110', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: 7500 } } }))[0], 110); });
test('right at 3333 ms rounds to 116', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: 3333 } } }))[0], 116); });
test('negative t clamps to full bonus', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: -40 } } }))[0], 120); });
test('wrong name = -50', () => { assert.equal(scoreRound(base({ accuse: { 1: { pick: 3, t: 1000 } } }))[1], -50); });
test('Walang sumingit when someone cut = -50', () => { assert.equal(scoreRound(base({ accuse: { 1: { pick: -1, t: 1000 } } }))[1], -50); });
test('no answer = 0', () => { assert.equal(scoreRound(base())[3], 0); });
test('Sumingit earns +50 per wrong or silent Inspector (2 fooled = +100)', () => {
  const d = scoreRound(base({ accuse: { 0: { pick: 2, t: 0 }, 1: { pick: 4, t: 0 }, 4: { pick: 2, t: 0 } } }));
  assert.equal(d[2], 100);   // slot 1 wrong, slot 3 silent
});
test('Sumingit max is +200 with 5 members', () => { assert.equal(scoreRound(base())[2], 200); });
test('bluff: right answer is -1', () => {
  const g = base({ cutAt: null, cutTime: null, after: [0, 1, 2, 3, 4], accuse: { 0: { pick: -1, t: 0 }, 1: { pick: 2, t: 0 } } });
  const d = scoreRound(g);
  assert.equal(d[0], 120);
  assert.equal(d[1], -50);
  assert.equal(d[2], 150);   // slots 1, 3, 4 wrong or silent
});
test('fair round: sumingit -1, -1 is right, a name is -50, no bonus entry', () => {
  const g = base({ sumingit: -1, cutAt: null, cutTime: null, accuse: { 0: { pick: -1, t: 0 }, 1: { pick: 3, t: 0 } } });
  const d = scoreRound(g);
  assert.equal(d[0], 120); assert.equal(d[1], -50); assert.equal(d[2], 0);
  assert.deepEqual(Object.keys(d).map(Number).sort(), [0, 1, 2, 3, 4]);
});
test("the Sumingit's own accuse row is ignored", () => { assert.equal(scoreRound(base({ accuse: { 2: { pick: 2, t: 0 } } }))[2], 200); });
test('[RF1] group of 4: 2 silent Inspectors = +100 for the Sumingit', () => {
  const g = base({ members: [0, 1, 2, 3], sumingit: 3, order: [0, 1, 2, 3], after: [0, 3, 1, 2], cutAt: 1, accuse: { 0: { pick: 3, t: 0 } } });
  const d = scoreRound(g);
  assert.equal(d[0], 120); assert.equal(d[3], 100);
});
test('[RF1] group of 3 active players: max Sumingit bonus is +100', () => {
  const g = base({ members: [0, 1, 2], sumingit: 2, order: [0, 1, 2], after: [0, 2, 1], cutAt: 1 });
  assert.equal(scoreRound(g)[2], 100);
});
test('[RF1] group of 6: max Sumingit bonus is +250', () => {
  const g = base({ members: [0, 1, 2, 3, 4, 5], order: [0, 1, 2, 3, 4, 5], after: [0, 2, 1, 3, 4, 5] });
  assert.equal(scoreRound(g)[2], 250);
});
test('[RF1] group of 7: max Sumingit bonus is +300', () => {
  const g = base({ members: [0, 1, 2, 3, 4, 5, 6], sumingit: 6, order: [0, 1, 2, 3, 4, 5, 6], after: [0, 6, 1, 2, 3, 4, 5], cutAt: 1 });
  const d = scoreRound(g);
  assert.equal(d[6], 300);
  assert.deepEqual(Object.keys(d).map(Number).sort(), [0, 1, 2, 3, 4, 5, 6]);
});
test('puzzle: right +150, wrong 0, none 0', () => {
  assert.deepEqual(scorePuzzle([0, 1, 2], 2, { 0: 2, 1: 0 }), { 0: 150, 1: 0, 2: 0 });
});
