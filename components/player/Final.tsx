'use client';

import type { JSX } from 'react';
import type { PlayerState, Slot } from '../../lib/types';
import { GNAMES } from '../../lib/protocol';
import { avatarFor } from '../../lib/assets';
import { FINAL } from '../../lib/copy';
import { Art } from '../Art';

export interface FinalProps {
  state: PlayerState;
}

function top3FromTot(tot: number[]): Array<[Slot, number]> {
  return tot
    .map((total: number, slot: number): [Slot, number] => [slot, total])
    .sort((a: [Slot, number], b: [Slot, number]): number => b[1] - a[1] || a[0] - b[0])
    .slice(0, 3);
}

function displayedRank(podium: Array<[Slot, number]>, index: number, rk: number[]): number {
  const row = podium[index];
  if (row === undefined) return index + 1;
  const known = rk[row[0]];
  if (known !== undefined && known > 0) return known;
  let rank = 1;
  for (let i = 0; i < index; i++) {
    if (podium[i]?.[1] !== row[1]) rank = i + 2;
  }
  return rank;
}

// Demo reference/pila-demo.html lines 730-731 (view() final branch).
export function Final({ state }: FinalProps): JSX.Element {
  const me: Slot | undefined = state.slot;
  const g: number = state.g !== undefined && state.g >= 0 ? state.g : -1;
  const groupName: string = g < 0 ? '' : GNAMES[g] ?? '';
  const rank: number = me !== undefined ? (state.rk[me] ?? state.myRank) : state.myRank;
  const score: number = me !== undefined ? (state.tot[me] ?? state.myScore) : state.myScore;
  const total: number = state.tot.length;
  const podium: Array<[Slot, number]> = state.podium ?? top3FromTot(state.tot);
  const top3: boolean = rank >= 1 && rank <= 3;
  const lines: string[] = FINAL.player(top3);
  const body: string[] = top3 ? lines.slice(1) : lines;

  return (
    <div>
      <p className="eyebrow">Final</p>
      <div className="ticket">
        <span className="hint">
          {state.nick}
          {groupName === '' ? null : ` · Grupo ${groupName}`}
        </span>
        <div className="big">{`#${rank}`}</div>
        <span>{`sa ${total} players · ${score} pts`}</span>
      </div>
      <div className="mini">
        {podium.map(([slot, pts]: [Slot, number], i: number): JSX.Element => (
          <span key={slot} className={me !== undefined && slot === me ? 'you' : undefined}>
            <Art name={avatarFor(slot)} width={24} height={24} />
            {`${displayedRank(podium, i, state.rk)} ${state.nicks[slot] ?? ''} ${pts}`}
          </span>
        ))}
      </div>
      {top3 ? (
        <p>
          <b>{lines[0] ?? ''}</b>
        </p>
      ) : null}
      {body.length === 0 ? null : (
        <p>
          <b>{body[0] ?? ''}</b>
          {body.length > 1 ? ` ${body.slice(1).join(' ')}` : null}
        </p>
      )}
    </div>
  );
}

export default Final;
