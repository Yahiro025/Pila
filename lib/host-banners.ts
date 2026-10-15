import type { HostView } from './contracts';
import { PUZZLE_BANNER, STEP_TAG, roundBannerText } from './copy';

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

export function hostStepTag(view: HostView): string {
  if (view.step === 'role') return STEP_TAG.role;
  if (view.step === 'memorize') return STEP_TAG.tandaan(4);
  if (view.step === 'galaw') return STEP_TAG.galaw;
  if (view.step === 'accuse') return STEP_TAG.accuse;
  if (view.step === 'result') return STEP_TAG.result;
  if (view.step === 'watch') return STEP_TAG.watch;
  if (view.step === 'answer') return STEP_TAG.answer;
  return '';
}
