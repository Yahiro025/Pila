import test from 'node:test';
import assert from 'node:assert/strict';
import type { HostView } from '../lib/contracts';
import { roundBanner, puzzleBanner, hostStepTag } from '../lib/host-banners';
import { PUZZLE_BANNER } from '../lib/copy';

const PLAYERS: HostView['players'] = [
  { slot: 0, nick: 'Rey', g: 0 },
  { slot: 1, nick: 'Migo', g: 0 },
  { slot: 2, nick: 'Bea', g: 0 },
  { slot: 3, nick: 'Ana', g: 0 },
  { slot: 4, nick: 'Jun', g: 0 },
  { slot: 5, nick: 'Luz', g: 1 },
  { slot: 6, nick: 'Oca', g: 1 },
  { slot: 7, nick: 'Ivy', g: 1 },
  { slot: 8, nick: 'Eli', g: 1 },
  { slot: 9, nick: 'Kai', g: 1 },
];

const SUMINGIT_NICKS = ['Bea', 'Ivy'];

function baseGroups(
  step: string,
): HostView['groups'] {
  const withResult = step === 'result';
  return [
    {
      g: 0,
      name: 'Halo-halo',
      order: [0, 1, 2, 3, 4],
      answered: withResult ? 3 : 1,
      of: 4,
      ...(withResult ? { sumingit: 2 as const, cut: true as const, correct: 1 } : {}),
    },
    {
      g: 1,
      name: 'Taho',
      order: [5, 6, 7, 8, 9],
      answered: withResult ? 2 : 0,
      of: 4,
      ...(withResult ? { sumingit: 7 as const, cut: false as const, correct: 1 } : {}),
    },
  ];
}

function roundView(step: string): HostView {
  return {
    code: 'ABCD',
    link: '/ABCD',
    phase: 'round',
    step,
    r: 0,
    paused: false,
    pauseRequested: false,
    chatOn: true,
    timer: step === 'result' ? null : { t0: 1_000_000, dur: 8000 },
    players: PLAYERS,
    groups: baseGroups(step),
    answeredTotal: step === 'result' ? 5 : 1,
    expectedTotal: 8,
    top10: [],
    closing: false,
    exampleGroup: 0,
  };
}

function puzzleView(step: string): HostView {
  const v = roundView(step);
  v.phase = 'puzzle';
  return v;
}

const ALL_STEPS = ['role', 'memorize', 'galaw', 'accuse', 'watch', 'answer', 'result'];

test('roundBanner returns null for every step except result', () => {
  for (const step of ALL_STEPS) {
    const out = roundBanner(roundView(step));
    if (step === 'result') {
      assert.ok(out !== null, `expected banner at result, got null`);
    } else {
      assert.equal(out, null, `expected null at step ${step}`);
    }
  }
});

test('roundBanner at result names the Sumingit and the Tama n/N', () => {
  const out = roundBanner(roundView('result'));
  assert.ok(out !== null);
  assert.ok(out.title.includes('Bea'), `title should name Bea: ${out.title}`);
  assert.ok(out.body.includes('Tama:'), `body should contain Tama:: ${out.body}`);
  assert.ok(out.body.includes(' / '), `body should contain n / N: ${out.body}`);
});

test('roundBanner reports correct answers, not the number of answers submitted', () => {
  const v = roundView('result');
  const out = roundBanner(v);
  assert.ok(out !== null);
  assert.ok(out.body.includes('Tama: 1 / 4'), `expected 1 correct out of 4 inspectors: ${out.body}`);
});

test('roundBanner fair round wording names no Sumingit', () => {
  const v = roundView('result');
  v.groups = [
    { g: 0, name: 'Halo-halo', order: [0, 1, 2, 3, 4], answered: 4, of: 5, correct: 2, sumingit: -1, cut: false },
    { g: 1, name: 'Taho', order: [5, 6, 7, 8, 9], answered: 3, of: 5, correct: 1, sumingit: -1, cut: false },
  ];
  const out = roundBanner(v);
  assert.ok(out !== null);
  assert.ok(out.title.includes('Patas na round'), `fair title: ${out.title}`);
  for (const n of SUMINGIT_NICKS) {
    assert.ok(!out.title.includes(n), `fair title leaks ${n}`);
    assert.ok(!out.body.includes(n), `fair body leaks ${n}`);
  }
  assert.ok(out.body.includes('Tama: 2 / 5'), `fair body needs correct n / N: ${out.body}`);
});

test('puzzleBanner only at puzzle result', () => {
  for (const step of ALL_STEPS) {
    const out = puzzleBanner(puzzleView(step));
    if (step === 'result') {
      assert.ok(out !== null, 'expected puzzle banner at result');
      assert.equal(out.title, PUZZLE_BANNER.title);
      assert.equal(out.body, PUZZLE_BANNER.body);
    } else {
      assert.equal(out, null, `expected null at puzzle step ${step}`);
    }
  }
  assert.equal(puzzleBanner(roundView('result')), null);
});

test('no pre-result string contains a Sumingit nickname', () => {
  for (const step of ['role', 'memorize', 'galaw', 'accuse', 'watch', 'answer']) {
    const rv = roundView(step);
    const pv = puzzleView(step);
    const parts: string[] = [hostStepTag(rv), hostStepTag(pv)];
    const rb = roundBanner(rv);
    const pb = puzzleBanner(pv);
    if (rb !== null) parts.push(rb.title, rb.body);
    if (pb !== null) parts.push(pb.title, pb.body);
    for (const text of parts) {
      for (const nick of SUMINGIT_NICKS) {
        assert.ok(!text.includes(nick), `pre-result leak at ${step}: ${JSON.stringify(text)} contains ${nick}`);
      }
    }
  }
});
