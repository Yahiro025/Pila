import test from 'node:test';
import assert from 'node:assert/strict';
import { genPuzzles, applyOps, explainPuzzle, askText, puzzleTimeline } from '../lib/puzzle';
import { mulberry32 } from '../lib/rng';
import { T } from '../lib/protocol';

const mk = (n: number) => Array.from({ length: n }, (_, i) => i);
const outs = [100, 101, 102, 103, 104, 105];

test('applyOps deq/enq', () => { assert.deepEqual(applyOps([1, 2, 3], [{ op: 'deq' }, { op: 'enq', x: 9 }]), [2, 3, 9]); });
test('[RF1] sizes 3..7 x 200 seeds: 4 distinct options, no repeated slot in an option, right is correct', () => {
  for (const n of [3, 4, 5, 6, 7]) {
    for (let seed = 0; seed < 200; seed++) {
      const ps = genPuzzles({ group: mk(n), outsiders: outs, rng: mulberry32(seed) });
      assert.equal(ps.length, 3);
      assert.deepEqual(ps.map((p) => p.ask), ['front', 'rear', 'order']);
      ps.forEach((p) => {
        assert.equal(p.opts.length, 4, `n=${n} seed=${seed}`);
        assert.equal(new Set(p.opts.map((o) => JSON.stringify(o))).size, 4, `dup n=${n} seed=${seed}`);
        p.opts.forEach((o) => assert.equal(new Set(o).size, o.length, `slot repeated inside an option n=${n} seed=${seed}`));
        assert.ok(p.right >= 0 && p.right < 4);
        const fin = applyOps(p.names, p.ops);
        const truth = p.ask === 'front' ? [fin[0]] : p.ask === 'rear' ? [fin[fin.length - 1]] : fin;
        assert.deepEqual(p.opts[p.right], truth, `n=${n} seed=${seed} ask=${p.ask}`);
        assert.deepEqual([...p.names].sort((a, b) => a - b), mk(n));
        const xs = p.ops.filter((o) => o.op === 'enq').map((o) => (o as { x: number }).x);
        xs.forEach((x) => assert.ok(outs.includes(x)));
        assert.equal(new Set(xs).size, xs.length);
      });
    }
  }
});
test('[RF1] n>=4: every P3 option has the same length as the answer (no eliminating by counting)', () => {
  for (const n of [4, 5, 6, 7]) {
    for (let seed = 0; seed < 100; seed++) {
      const p3 = genPuzzles({ group: mk(n), outsiders: outs, rng: mulberry32(seed) })[2]!;
      const len = p3.opts[p3.right]!.length;
      p3.opts.forEach((o) => assert.equal(o.length, len, `n=${n} seed=${seed}`));
    }
  }
});
test('[RF1] n=3: every P3 option has the same length as the answer (no eliminating by counting)', () => {
  for (let seed = 0; seed < 100; seed++) {
    const p3 = genPuzzles({ group: mk(3), outsiders: outs, rng: mulberry32(seed) })[2]!;
    const len = p3.opts[p3.right]!.length;
    p3.opts.forEach((o) => assert.equal(o.length, len, `n=3 seed=${seed}`));
  }
});
test('[RF1] two-player groups: all puzzles have four distinct options and P3 stays singleton', () => {
  for (let seed = 0; seed < 200; seed++) {
    const ps = genPuzzles({ group: [0, 1], outsiders: [2, 3], rng: mulberry32(seed) });
    assert.equal(ps.length, 3, `seed=${seed}`);
    ps.forEach((p) => {
      assert.equal(p.opts.length, 4, `seed=${seed} ask=${p.ask}`);
      assert.equal(new Set(p.opts.map((o) => JSON.stringify(o))).size, 4, `seed=${seed} ask=${p.ask}`);
    });
    const p3 = ps[2]!;
    const truth = applyOps(p3.names, p3.ops);
    assert.deepEqual(p3.opts[p3.right], truth, `seed=${seed}`);
    p3.opts.forEach((option) => assert.equal(option.length, truth.length, `seed=${seed}`));
  }
});
test('two-player P3 explanation tracks the enqueued name dequeued third', () => {
  const [p3] = genPuzzles({ group: [0, 1], outsiders: [2, 3], rng: mulberry32(0) }).slice(2);
  const nicks = ['Ana', 'Ben', 'Cora', 'Dino'];
  const x = (p3!.ops[2] as { op: 'enq'; x: number }).x;
  const y = (p3!.ops[3] as { op: 'enq'; x: number }).x;
  const [a, b] = p3!.names;
  assert.equal(
    explainPuzzle(p3!, nicks, p3!.right),
    `Tinawag sina ${nicks[a!]} at ${nicks[b!]} mula sa front. Pumasok sina ${nicks[x]} at ${nicks[y]} sa rear. Ang unang dumating, si ${nicks[x]}, ang tinawag. Ang natira ay ${nicks[y]}.`,
  );
});
test('P1 right is the second name; P2 right is the enqueued outsider', () => {
  const [p1, p2] = genPuzzles({ group: mk(5), outsiders: outs, rng: mulberry32(5) });
  assert.deepEqual(p1!.opts[p1!.right], [p1!.names[1]]);
  const x = (p2!.ops[1] as { op: 'enq'; x: number }).x;
  assert.deepEqual(p2!.opts[p2!.right], [x]);
});
test('ops shapes', () => {
  const [p1, p2, p3] = genPuzzles({ group: mk(5), outsiders: outs, rng: mulberry32(6) });
  assert.deepEqual(p1!.ops.map((o) => o.op), ['deq']);
  assert.deepEqual(p2!.ops.map((o) => o.op), ['deq', 'enq', 'deq']);
  assert.deepEqual(p3!.ops.map((o) => o.op), ['deq', 'deq', 'enq', 'enq', 'deq']);
});
test('explain uses nicks and the demo wording', () => {
  const nicks = Array.from({ length: 110 }, (_, i) => 'n' + i);
  const p = { names: [0, 1, 2, 3, 4], ops: [{ op: 'deq' as const }], ask: 'front' as const, opts: [[1], [0], [2], [4]] };
  assert.equal(explainPuzzle(p, nicks, 0), 'Si n0 ang front kaya siya ang unang lumabas. Ang susunod na front ay si n1.');
});
test('askText matches the demo questions', () => {
  assert.equal(askText('front'), 'Sino ang susunod na tatawagin?');
  assert.equal(askText('rear'), 'Sino ang huli sa pila ngayon?');
  assert.equal(askText('order'), 'Ano ang pila ngayon, mula front hanggang rear?');
});
test('deterministic per seed', () => {
  assert.deepEqual(genPuzzles({ group: mk(5), outsiders: outs, rng: mulberry32(9) }), genPuzzles({ group: mk(5), outsiders: outs, rng: mulberry32(9) }));
});
test('puzzleTimeline keeps watch intro unscaled and derives legacy intro duration', () => {
  const n = 3; const full = T.PUZ_WATCH_MS + T.PUZ_STEP_MS * n + T.PUZ_ANSWER_MS;
  const a = puzzleTimeline({ t0: 1000, dur: full, wans: T.PUZ_ANSWER_MS }, n);
  assert.deepEqual(a, {
    watchEnd: 1000 + T.PUZ_WATCH_MS,
    stepMs: T.PUZ_STEP_MS,
    answerOpen: 1000 + full - T.PUZ_ANSWER_MS,
    answerEnd: 1000 + full,
  });
  const fastDur = T.PUZ_WATCH_MS + T.PUZ_STEP_MS * n * 0.4 + T.PUZ_ANSWER_MS * 0.4;
  const b = puzzleTimeline({ t0: 1000, dur: fastDur, wans: 0.4 * T.PUZ_ANSWER_MS }, n);
  assert.equal(b.watchEnd, 1000 + T.PUZ_WATCH_MS); assert.equal(b.stepMs, 0.4 * T.PUZ_STEP_MS);
  assert.equal(b.answerOpen, 1000 + fastDur - 0.4 * T.PUZ_ANSWER_MS);
  // A payload persisted before this pacing change (watch 2500, answer 15000) keeps the intro
  // length it was written with; these are payload values, not the live T constants.
  const LEGACY_WATCH_MS = 2500; const LEGACY_ANSWER_MS = 15000;
  const oldFull = LEGACY_WATCH_MS + T.PUZ_STEP_MS * n + LEGACY_ANSWER_MS;
  const legacy = puzzleTimeline({ t0: 1000, dur: oldFull * 0.4, wans: 0.4 * LEGACY_ANSWER_MS }, n);
  assert.equal(legacy.watchEnd, 1000 + 0.4 * LEGACY_WATCH_MS, 'old fast payloads retain their original intro length');
});

// P2 decoy: a non-member is any option slot outside the group.
const nonMemberOpts = (opts: number[][], group: number[]): number[][] =>
  opts.filter((o) => o.length === 1 && !group.includes(o[0]!));
test('[P2 decoy] sizes 3..7 x 200 seeds: exactly 2 non-members (arriving X + one decoy outsider), right is X', () => {
  for (const n of [3, 4, 5, 6, 7]) {
    for (let seed = 0; seed < 200; seed++) {
      const group = mk(n);
      const p2 = genPuzzles({ group, outsiders: outs, rng: mulberry32(seed) })[1]!;
      const x = (p2.ops[1] as { op: 'enq'; x: number }).x;
      assert.ok(!group.includes(x), `X must be a non-member n=${n} seed=${seed}`);
      assert.deepEqual(p2.opts[p2.right], [x], `n=${n} seed=${seed}`);
      const non = nonMemberOpts(p2.opts, group);
      assert.equal(non.length, 2, `n=${n} seed=${seed}`);
      const decoy = non.map((o) => o[0]).find((v) => v !== x);
      assert.ok(decoy !== undefined && outs.includes(decoy), `decoy n=${n} seed=${seed}`);
    }
  }
});
test('[P2 decoy] n>=4: picking the first non-member is wrong on a decent share of seeds', () => {
  for (const n of [4, 5, 6, 7]) {
    let wrong = 0;
    for (let seed = 0; seed < 200; seed++) {
      const group = mk(n);
      const p2 = genPuzzles({ group, outsiders: outs, rng: mulberry32(seed) })[1]!;
      const guess = p2.opts.findIndex((o) => !group.includes(o[0]!));
      if (guess !== p2.right) wrong++;
    }
    assert.ok(wrong >= 50, `n=${n} wrong=${wrong}/200`);
  }
});
test('[P2 decoy] outsiders length 2: 4 distinct options, right is X, the other outsider is the decoy', () => {
  const two = [100, 101];
  for (const n of [3, 4, 5, 6, 7]) {
    for (let seed = 0; seed < 200; seed++) {
      const group = mk(n);
      const p2 = genPuzzles({ group, outsiders: two, rng: mulberry32(seed) })[1]!;
      assert.equal(p2.opts.length, 4, `n=${n} seed=${seed}`);
      assert.equal(new Set(p2.opts.map((o) => JSON.stringify(o))).size, 4, `dup n=${n} seed=${seed}`);
      p2.opts.forEach((o) => assert.equal(new Set(o).size, o.length, `repeat n=${n} seed=${seed}`));
      const x = (p2.ops[1] as { op: 'enq'; x: number }).x;
      assert.deepEqual(p2.opts[p2.right], [x], `n=${n} seed=${seed}`);
      const non = nonMemberOpts(p2.opts, group).map((o) => o[0]!).sort((a, b) => a - b);
      assert.deepEqual(non, two, `n=${n} seed=${seed}`);
    }
  }
});
test('[P2 decoy] outsiders length 1: falls back without throwing, P2 has 4 distinct options with the right one', () => {
  // Only P2 is checked: P3 needs two outsiders and enqueues undefined with one (pre-existing, not in scope).
  for (const n of [3, 4, 5, 6, 7]) {
    for (let seed = 0; seed < 200; seed++) {
      const group = mk(n);
      const p2 = genPuzzles({ group, outsiders: [100], rng: mulberry32(seed) })[1]!;
      assert.equal(p2.opts.length, 4, `n=${n} seed=${seed}`);
      assert.equal(new Set(p2.opts.map((o) => JSON.stringify(o))).size, 4, `dup n=${n} seed=${seed}`);
      p2.opts.forEach((o) => assert.equal(new Set(o).size, o.length, `repeat n=${n} seed=${seed}`));
      const x = (p2.ops[1] as { op: 'enq'; x: number }).x;
      assert.deepEqual(p2.opts[p2.right], [x], `n=${n} seed=${seed}`);
      assert.equal(nonMemberOpts(p2.opts, group).length, 1, `fallback n=${n} seed=${seed}`);
    }
  }
});
