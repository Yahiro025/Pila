import type { HostView } from './contracts';
import { PUZZLE_BANNER, RANK_BOARD, STEP_TAG, roundBannerText } from './copy';
import { PUZZLES, ROUNDS, T } from './protocol';

export interface HostBanner {
  title: string;
  body: string;
  good: boolean;
}

function nickOf(view: HostView, slot: number): string {
  for (const p of view.players) {
    if (p.slot === slot) return p.nick;
  }
  return 'Slot ' + String(slot);
}

function exampleOrFirst(view: HostView): HostView['groups'][number] | null {
  for (const g of view.groups) {
    if (g.g === view.exampleGroup) return g;
  }
  if (view.groups.length > 0) return view.groups[0]!;
  return null;
}

export function roundBanner(view: HostView): HostBanner | null {
  if (view.phase !== 'round') return null;
  if (view.step !== 'result') return null;
  const g = exampleOrFirst(view);
  if (g === null) return null;
  if (g.sumingit === undefined) return null;
  if (g.sumingit === -1) {
    return roundBannerText({
      fair: true,
      group: g.name,
      sumingit: '',
      cut: false,
      right: g.correct ?? 0,
      of: g.of,
    });
  }
  return roundBannerText({
    fair: false,
    group: g.name,
    sumingit: nickOf(view, g.sumingit),
    cut: g.cut ?? false,
    right: g.correct ?? 0,
    of: g.of,
  });
}

export function puzzleBanner(view: HostView): { title: string; body: string } | null {
  if (view.phase !== 'puzzle') return null;
  if (view.step !== 'result') return null;
  return { title: PUZZLE_BANNER.title, body: PUZZLE_BANNER.body };
}

// Demo reference/pila-demo.html line 568 (`Tandaan ang pila · c`, c counting
// WA, WA-1, ... 1) and the Task 2.5 countdown: the memorize step lasts
// T.MEMORIZE_STEPS steps of `wa / T.MEMORIZE_STEPS` ms. The engine extends the
// role deadline by the memorize window (`lib/engine/round.ts` memorize entry),
// so `view.timer` during memorize spans role + memorize; the memorize window is
// the last T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS of it, and one step is
// `wa / T.MEMORIZE_STEPS` of that window. Speed cancels out (D4).
const MEMORIZE_MS: number = T.MEMORIZE_STEPS * T.MEMORIZE_STEP_MS;
const ROLE_AND_MEMORIZE_MS: number = T.ROLE_MS + MEMORIZE_MS;
// The ratios above are inexact in binary; a hair of slack keeps a step boundary
// on the lower number (4, 3, 2, 1), like the demo's own 1 s loop.
const COUNT_EPS: number = 1e-9;

function memorizeStep(view: HostView): number {
  const timer = view.timer;
  if (timer === null || timer === undefined || timer.dur <= 0) return T.MEMORIZE_STEPS;
  const perStep: number = (timer.dur * (MEMORIZE_MS / ROLE_AND_MEMORIZE_MS)) / T.MEMORIZE_STEPS;
  if (!(perStep > 0)) return T.MEMORIZE_STEPS;
  const now: number = view.serverNow ?? timer.t0;
  const remaining: number = timer.t0 + timer.dur - now;
  return Math.min(T.MEMORIZE_STEPS, Math.max(1, Math.ceil(remaining / perStep - COUNT_EPS)));
}

export function hostStepTag(view: HostView): string {
  if (view.step === 'role') return STEP_TAG.role;
  if (view.step === 'memorize') return STEP_TAG.tandaan(memorizeStep(view));
  if (view.step === 'galaw') return STEP_TAG.galaw;
  if (view.step === 'accuse') return STEP_TAG.accuse;
  if (view.step === 'result') return STEP_TAG.result;
  if (view.step === 'watch') return STEP_TAG.watch;
  if (view.step === 'answer') return STEP_TAG.answer;
  return '';
}

// The Top 10 label (demo 391, 405, 582, 658). The demo relabels the board after
// every result and leaves the label in place until the next one, which is
// reproducible from `phase`/`step`/`r` alone:
//   - at a round result:        Ranking pagkatapos ng Round <r + 1>
//   - other steps of round r:   the previous result, Round <r> (nothing before
//                               the first round's result)
//   - at a puzzle result:       Ranking pagkatapos ng Puzzle <r + 1>
//   - other puzzle steps:       the previous result, Puzzle <r>, or the last
//                               round result
//   - final:                    Ranking pagkatapos ng Puzzle 3
export function rankBoardLabel(view: Pick<HostView, 'phase' | 'step' | 'r'>): string {
  if (view.phase === 'round') {
    if (view.step === 'result') return RANK_BOARD.after('Round ' + String(view.r + 1));
    return view.r > 0 ? RANK_BOARD.after('Round ' + String(view.r)) : RANK_BOARD.before;
  }
  if (view.phase === 'puzzle') {
    if (view.step === 'result') return RANK_BOARD.after('Puzzle ' + String(view.r + 1));
    return view.r > 0
      ? RANK_BOARD.after('Puzzle ' + String(view.r))
      : RANK_BOARD.after('Round ' + String(ROUNDS));
  }
  if (view.phase === 'final') return RANK_BOARD.after('Puzzle ' + String(PUZZLES));
  return RANK_BOARD.before;
}
