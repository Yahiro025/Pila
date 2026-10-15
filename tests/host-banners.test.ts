import test from 'node:test';
import assert from 'node:assert/strict';
import type { HostView } from '../lib/contracts';
import { roundBanner, puzzleBanner, hostStepTag, rankBoardLabel } from '../lib/host-banners';
import { PUZZLE_BANNER, RANK_BOARD, STEP_TAG } from '../lib/copy';
import { SPEED_FAST, T } from '../lib/protocol';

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
    awaitingNext: false,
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

// Demo 568 counts the memorize window down 4, 3, 2, 1 (`Tandaan ang pila · c`).
// `view.timer` during memorize spans the role window plus the memorize window
// (the engine extends the role deadline by the latter), so
//   timer.dur - T.ROLE_MS = scale(T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS)
// and one active step is that window divided by T.MEMORIZE_STEPS.
const MEM_R0 = 2_000_000;
// One active step is the memorize window (4 x MEMORIZE_STEP_MS, scaled) over 4.
const MEM_STEP_1: number = T.MEMORIZE_STEP_MS;
const MEM_STEP_FAST: number = T.MEMORIZE_STEP_MS * SPEED_FAST;
const MEM_END_1: number = T.MEMORIZE_STEPS * MEM_STEP_1;

function memorizeView(offsetMs: number, speed = 1): HostView {
  const wr = T.ROLE_MS;
  const wa = T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS * speed;
  const v = roundView('memorize');
  v.timer = { t0: MEM_R0, dur: wr + wa };
  v.serverNow = MEM_R0 + wr + offsetMs;
  return v;
}

test('hostStepTag counts the memorize countdown down from 4', () => {
  assert.equal(hostStepTag(memorizeView(0)), 'Tandaan ang pila · 4');
  assert.equal(hostStepTag(memorizeView(1)), 'Tandaan ang pila · 4');
  assert.equal(hostStepTag(memorizeView(MEM_STEP_1 - 1)), 'Tandaan ang pila · 4');
  assert.equal(hostStepTag(memorizeView(MEM_STEP_1)), 'Tandaan ang pila · 3');
  assert.equal(hostStepTag(memorizeView(2 * MEM_STEP_1 - 1)), 'Tandaan ang pila · 3');
  assert.equal(hostStepTag(memorizeView(2 * MEM_STEP_1)), 'Tandaan ang pila · 2');
  assert.equal(hostStepTag(memorizeView(3 * MEM_STEP_1)), 'Tandaan ang pila · 1');
  assert.equal(hostStepTag(memorizeView(4 * MEM_STEP_1 - 1)), 'Tandaan ang pila · 1');
  assert.equal(hostStepTag(memorizeView(4 * MEM_STEP_1)), 'Tandaan ang pila · 1');
  assert.equal(hostStepTag(memorizeView(MEM_END_1 + 3000)), 'Tandaan ang pila · 1');
});

test('hostStepTag memorize countdown keeps active step pace at ?fast=1', () => {
  assert.equal(hostStepTag(memorizeView(0, SPEED_FAST)), 'Tandaan ang pila · 4');
  assert.equal(hostStepTag(memorizeView(MEM_STEP_FAST - 1, SPEED_FAST)), 'Tandaan ang pila · 4');
  assert.equal(hostStepTag(memorizeView(MEM_STEP_FAST, SPEED_FAST)), 'Tandaan ang pila · 3');
  assert.equal(hostStepTag(memorizeView(2 * MEM_STEP_FAST, SPEED_FAST)), 'Tandaan ang pila · 2');
  assert.equal(hostStepTag(memorizeView(3 * MEM_STEP_FAST, SPEED_FAST)), 'Tandaan ang pila · 1');
  assert.equal(hostStepTag(memorizeView(4 * MEM_STEP_FAST, SPEED_FAST)), 'Tandaan ang pila · 1');
});

test('hostStepTag memorize falls back to 4 with no timer, no clock, or a stale clock', () => {
  const noTimer = roundView('memorize');
  noTimer.timer = null;
  assert.equal(hostStepTag(noTimer), STEP_TAG.tandaan(4));
  const noClock = roundView('memorize');
  noClock.timer = { t0: MEM_R0, dur: T.ROLE_MS + T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS };
  assert.equal(hostStepTag(noClock), 'Tandaan ang pila · 4');
  // a clock still at the round start reports the whole window, capped at 4
  assert.equal(hostStepTag(memorizeView(-T.ROLE_MS)), 'Tandaan ang pila · 4');
  // and a clock past the deadline never goes below 1
  assert.equal(hostStepTag(memorizeView(MEM_END_1 + 3000)), 'Tandaan ang pila · 1');
});

test('rankBoardLabel relabels the Top 10 exactly like the demo (demo 391, 405, 582, 658)', () => {
  const roundAt = (step: string, r: number): HostView => {
    const v = roundView(step);
    v.r = r;
    return v;
  };
  const puzzleAt = (step: string, r: number): HostView => {
    const v = puzzleView(step);
    v.r = r;
    return v;
  };
  assert.equal(rankBoardLabel(roundAt('role', 0)), RANK_BOARD.before);
  assert.equal(rankBoardLabel(roundAt('accuse', 0)), RANK_BOARD.before);
  assert.equal(rankBoardLabel(roundAt('result', 0)), 'Ranking pagkatapos ng Round 1');
  assert.equal(rankBoardLabel(roundAt('role', 1)), 'Ranking pagkatapos ng Round 1');
  assert.equal(rankBoardLabel(roundAt('galaw', 1)), 'Ranking pagkatapos ng Round 1');
  assert.equal(rankBoardLabel(roundAt('result', 1)), 'Ranking pagkatapos ng Round 2');
  assert.equal(rankBoardLabel(roundAt('result', 2)), 'Ranking pagkatapos ng Round 3');
  // the third round result stays on the board until the first puzzle result
  assert.equal(rankBoardLabel(puzzleAt('watch', 0)), 'Ranking pagkatapos ng Round 3');
  assert.equal(rankBoardLabel(puzzleAt('answer', 0)), 'Ranking pagkatapos ng Round 3');
  assert.equal(rankBoardLabel(puzzleAt('result', 0)), 'Ranking pagkatapos ng Puzzle 1');
  assert.equal(rankBoardLabel(puzzleAt('watch', 1)), 'Ranking pagkatapos ng Puzzle 1');
  assert.equal(rankBoardLabel(puzzleAt('result', 1)), 'Ranking pagkatapos ng Puzzle 2');
  assert.equal(rankBoardLabel(puzzleAt('answer', 2)), 'Ranking pagkatapos ng Puzzle 2');
  assert.equal(rankBoardLabel(puzzleAt('result', 2)), 'Ranking pagkatapos ng Puzzle 3');
});

test('rankBoardLabel: the lobby keeps the wave-2 label, the final keeps the last puzzle result', () => {
  const lobby = roundView('role');
  lobby.phase = 'lobby';
  assert.equal(rankBoardLabel(lobby), 'Ranking ng mga player');
  const final = puzzleView('result');
  final.phase = 'final';
  assert.equal(rankBoardLabel(final), 'Ranking pagkatapos ng Puzzle 3');
});
