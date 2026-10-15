'use client';

import { useEffect } from 'react';
import type { JSX } from 'react';
import type { Op, PlayerState, Slot } from '../../lib/types';
import { DIFF_LABELS, GNAMES, PUZZLES } from '../../lib/protocol';
import { applyOps, askText, explainPuzzle, puzzleTimeline } from '../../lib/puzzle';
import { stepAt } from '../../lib/player-state';
import { pzResultTitle } from '../../lib/copy';
import { buildRankCard } from '../../lib/rankcard';
import { LineView } from './LineView';
import { RankCard } from './RankCard';
import { TimerBar } from './TimerBar';

export interface PuzzleProps {
  state: PlayerState;
  nicks: string[];
  now: number;
  onAnswer: (i: number) => void;
}

// Demo reference/pila-demo.html playPuzzle (lines 632-661) and view() phase 2
// (lines 720-729). History lines copy the demo story text exactly:
// 'Tinawag si X.' for a dequeue, 'Dumating si X at pumila.' for an enqueue.

function nickOf(nicks: string[], slot: Slot): string {
  return nicks[slot] ?? String(slot);
}

function optText(opt: Slot[], nicks: string[]): string {
  return opt.map((s: Slot): string => nickOf(nicks, s)).join(', ');
}

// Task 2.7: floor((now - watchEnd) / stepMs) + 1, clamped to 0..opsLen, so a
// mid-animation refresh shows the correct replay state instead of restarting.
function opCount(now: number, watchEnd: number, stepMs: number, opsLen: number): number {
  if (opsLen <= 0) return 0;
  if (!(stepMs > 0)) return opsLen;
  const k: number = Math.floor((now - watchEnd) / stepMs) + 1;
  if (k <= 0) return 0;
  if (k >= opsLen) return opsLen;
  return k;
}

interface Replay {
  line: Slot[];
  hist: string[];
}

function replay(names: Slot[], ops: Op[], k: number, nicks: string[]): Replay {
  const n: number = Math.max(0, Math.min(k, ops.length));
  const line: Slot[] = applyOps(names, ops.slice(0, n));
  const hist: string[] = [];
  const q: Slot[] = names.slice();
  for (let i = 0; i < n; i++) {
    const o: Op = ops[i] as Op;
    if (o.op === 'deq') {
      const front: Slot = q[0] as Slot;
      hist.push('Tinawag si ' + nickOf(nicks, front) + '.');
      q.shift();
    } else {
      hist.push('Dumating si ' + nickOf(nicks, o.x) + ' at pumila.');
      q.push(o.x);
    }
  }
  return { line, hist };
}

function storyList(hist: string[]): JSX.Element {
  return (
    <ol className="story pstory">
      {hist.map((t: string, i: number): JSX.Element => (
        <li key={i} className={i === hist.length - 1 ? 'on' : undefined}>
          {t}
        </li>
      ))}
    </ol>
  );
}

export function Puzzle({ state, nicks, now, onAnswer }: PuzzleProps): JSX.Element {
  const puzzle = state.puzzle;
  const step = stepAt(state, now);
  const p: number = puzzle !== undefined ? puzzle.p : state.p;
  const diff: string = DIFF_LABELS[p] ?? '';
  const lab: string = 'Puzzle ' + String(p + 1) + ' / ' + String(PUZZLES) + (diff !== '' ? ' · ' + diff : '');

  const canAnswer: boolean =
    step === 'answer' && puzzle !== undefined && !state.answered && puzzle.opts.length > 0;

  // D40: keys 1 to 4 pick the puzzle answer. Ignored while typing in chat.
  useEffect(() => {
    if (!canAnswer || puzzle === undefined) return;
    const optsLen: number = puzzle.opts.length;
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const idx: number =
        e.key === '1' ? 0 : e.key === '2' ? 1 : e.key === '3' ? 2 : e.key === '4' ? 3 : -1;
      if (idx < 0 || idx >= optsLen) return;
      e.preventDefault();
      onAnswer(idx);
    };
    window.addEventListener('keydown', onKey);
    return (): void => {
      window.removeEventListener('keydown', onKey);
    };
  }, [canAnswer, puzzle, onAnswer]);

  if (state.phase !== 'puzzle' || puzzle === undefined) {
    return (
      <div>
        <p className="eyebrow">{lab}</p>
        <h3>Maghintay...</h3>
      </div>
    );
  }

  const tl = puzzleTimeline({ t0: state.t0, dur: state.dur, wans: state.wans }, puzzle.ops.length);

  if (step === 'watch') {
    const r: Replay = replay(puzzle.names, puzzle.ops, opCount(now, tl.watchEnd, tl.stepMs, puzzle.ops.length), nicks);
    return (
      <div>
        <p className="eyebrow">{lab}</p>
        <LineView order={r.line} nicks={nicks} meSlot={state.slot} />
        <h3>Panoorin ang pila ng grupo mo</h3>
        <p className="hint">May mga mangyayari sa pila. Pagkatapos, may tanong.</p>
        {storyList(r.hist)}
      </div>
    );
  }

  if (step === 'answer') {
    const full: Replay = replay(
      puzzle.names,
      puzzle.ops,
      opCount(now, tl.watchEnd, tl.stepMs, puzzle.ops.length),
      nicks,
    );
    if (state.answered) {
      return (
        <div>
          <p className="eyebrow">{lab}</p>
          <LineView order={full.line} nicks={nicks} meSlot={state.slot} />
          {storyList(full.hist)}
          <TimerBar t0={tl.answerOpen} dur={state.wans} now={() => now} />
          <h3>Naipadala na ✓</h3>
          <p className="hint">Hintayin ang resulta.</p>
        </div>
      );
    }
    return (
      <div>
        <p className="eyebrow">{lab}</p>
        <LineView order={full.line} nicks={nicks} meSlot={state.slot} />
        {storyList(full.hist)}
        <TimerBar t0={tl.answerOpen} dur={state.wans} now={() => now} />
        <h3>{askText(puzzle.ask)}</h3>
        <div className="opts">
          {puzzle.opts.map((opt: Slot[], i: number): JSX.Element => (
            <button
              key={i}
              type="button"
              className="opt"
              onClick={(): void => {
                if (!state.answered) onAnswer(i);
              }}
            >
              <kbd>{i + 1}</kbd>
              {optText(opt, nicks)}
            </button>
          ))}
        </div>
      </div>
    );
  }

  // step === 'result'
  const res = state.puzzleResult;
  if (res === undefined) {
    const full: Replay = replay(puzzle.names, puzzle.ops, puzzle.ops.length, nicks);
    return (
      <div>
        <p className="eyebrow">{lab}</p>
        <LineView order={full.line} nicks={nicks} meSlot={state.slot} />
        {storyList(full.hist)}
        <h3>Maghintay...</h3>
      </div>
    );
  }
  const g: number = state.g !== undefined && state.g >= 0 ? state.g : -1;
  const rightIdx: number = res.ans[g] ?? 0;
  const rightOpt: Slot[] = puzzle.opts[rightIdx] ?? [];
  const rightText: string = optText(rightOpt, nicks);
  const myDelta: number = state.slot === undefined ? 0 : (res.d[state.slot] ?? 0);
  const ok: boolean = myDelta > 0;
  const none: boolean = !state.answered;
  const cls: string = ok ? 'ok' : none ? 'zero' : 'no';
  const why: string = explainPuzzle(puzzle, nicks, rightIdx);
  const members: Slot[] = [];
  state.grp.forEach((gg: number, slot: Slot): void => {
    if (g >= 0 && gg === g) members.push(slot);
  });
  const pool: Slot[] = members.length > 0 ? members : puzzle.names.slice();
  const nOk: number = pool.filter((s: Slot): boolean => res.d[s] === 150).length;
  const gname: string = g < 0 ? '' : GNAMES[g] ?? String(g);
  const full: Replay = replay(puzzle.names, puzzle.ops, puzzle.ops.length, nicks);
  return (
    <div>
      <p className="eyebrow">{lab}</p>
      <LineView order={full.line} nicks={nicks} meSlot={state.slot} />
      {storyList(full.hist)}
      <div className={'result ' + cls}>
        <div className="pts">{ok ? '+150' : '0'}</div>
        <b>{pzResultTitle({ ok, none })}</b>
        <span>
          Sagot: {rightText}. {why}
        </span>
      </div>
      <p className="hint">
        Tama sa grupo {gname}: {nOk} / {pool.length}
      </p>
      {state.slot === undefined ? null : (
        <RankCard
          label={'Puzzle ' + String(p + 1)}
          data={buildRankCard(state.tot, state.mv, state.slot)}
          nicks={nicks}
          meSlot={state.slot}
        />
      )}
    </div>
  );
}

export default Puzzle;
