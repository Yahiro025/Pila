'use client';

import type { JSX } from 'react';
import type { HostView } from '../../lib/contracts';
import type { Op, Slot } from '../../lib/types';
import { DIFF_LABELS, PUZZLES } from '../../lib/protocol';
import { hostFeed } from '../../lib/copy';
import { hostStepTag, puzzleBanner } from '../../lib/host-banners';
import { applyOps, puzzleTimeline } from '../../lib/puzzle';
import { TimerBar } from '../player/TimerBar';
import { GroupCard } from './GroupCard';
import { Top10 } from './Top10';

export interface PuzzleViewProps {
  view: HostView;
}

interface PuzzleReplay {
  line: Slot[];
  history: string[];
}

function replayPuzzle(view: HostView, nicks: string[]): PuzzleReplay | null {
  const puzzle = view.puzzle;
  if (puzzle === undefined) return null;
  const timeline = puzzleTimeline(puzzle, puzzle.ops.length);
  const now = view.serverNow ?? puzzle.t0;
  const count: number = view.step === 'result' || timeline.stepMs <= 0
    ? puzzle.ops.length
    : Math.max(
        0,
        Math.min(puzzle.ops.length, Math.floor((now - timeline.watchEnd) / timeline.stepMs) + 1),
      );
  const line = applyOps(puzzle.names, puzzle.ops.slice(0, count));
  const queue = puzzle.names.slice();
  const history: string[] = [];
  for (let i = 0; i < count; i++) {
    const op: Op | undefined = puzzle.ops[i];
    if (op === undefined) continue;
    if (op.op === 'deq') {
      const slot: Slot | undefined = queue.shift();
      history.push('Tinawag si ' + (slot === undefined ? '' : (nicks[slot] ?? String(slot))) + '.');
    } else {
      history.push('Dumating si ' + (nicks[op.x] ?? String(op.x)) + ' at pumila.');
      queue.push(op.x);
    }
  }
  return { line, history };
}

export function PuzzleView({ view }: PuzzleViewProps): JSX.Element {
  const banner = puzzleBanner(view);
  const nicks: string[] = [];
  for (const p of view.players) {
    nicks[p.slot] = p.nick;
  }
  const feed: string = hostFeed(view.step);
  const timerNow = (): number => view.serverNow ?? view.timer?.t0 ?? 0;
  const diff: string = view.r >= 0 && view.r < DIFF_LABELS.length ? DIFF_LABELS[view.r]! : '';
  const example = view.groups.find((g) => g.g === view.exampleGroup) ?? view.groups[0];
  const replay = replayPuzzle(view, nicks);
  return (
    <div className="screen">
      <div className="pmain" style={{ maxWidth: 'none', width: 'auto', margin: 0 }}>
        <div className="rhead">
          <b>
            Puzzle {view.r + 1} / {PUZZLES}
          </b>
          <span className="tag hot">{hostStepTag(view)}</span>
          {diff === '' ? null : <span className="tag">{diff}</span>}
        </div>
        {view.timer === null ? null : (
          <TimerBar t0={view.timer.t0} dur={view.timer.dur} now={timerNow} />
        )}
        {feed === '' ? null : (
          <div className="feed">
            <span>{feed}</span>
          </div>
        )}
        <p className="msg">
          Sumagot na: {view.answeredTotal} / {view.expectedTotal}
        </p>
        {replay === null ? (
          example === undefined ? null : (
            <div className="glanes">
              <GroupCard group={example} example={true} nicks={nicks} />
            </div>
          )
        ) : (
          <div className="gcard mine">
            <div className="chips">
              {replay.line.map((slot: Slot, i: number): JSX.Element => (
                <span key={slot} className="chip">
                  <span className="pos">{i + 1}</span>
                  <span className="nm">{nicks[slot] ?? String(slot)}</span>
                </span>
              ))}
            </div>
            <ol className="story">
              {replay.history.map((line: string, i: number): JSX.Element => (
                <li key={i} className={i === replay.history.length - 1 ? 'on' : undefined}>
                  {line}
                </li>
              ))}
            </ol>
          </div>
        )}
        {banner === null ? null : (
          <div className="banner good">
            <b>{banner.title}</b>
            {banner.body}
          </div>
        )}
        {view.step === 'result' ? <Top10 rows={view.top10} view={view} /> : null}
      </div>
    </div>
  );
}

export default PuzzleView;
