'use client';

import type { JSX } from 'react';
import type { Slot } from '../../lib/types';
import type { RankCardData } from '../../lib/rankcard';
import { moveLabel, rankGapText } from '../../lib/copy';

export interface RankCardProps {
  label: string;
  data: RankCardData;
  nicks: string[];
  meSlot?: Slot;
}


// Demo reference/pila-demo.html lines 408-414 (rankCardHTML).
export function RankCard({ label, data, nicks, meSlot }: RankCardProps): JSX.Element {
  const mvClass: string = data.move > 0 ? 'mv up' : data.move < 0 ? 'mv dn' : 'mv';
  const gapName: string = data.gap === null ? '' : (nicks[data.gap.slot] ?? '');
  const isMe = (slot: Slot): boolean => meSlot !== undefined && slot === meSlot;

  return (
    <div className="rkcard">
      <span className="hint">Ranking pagkatapos ng {label}</span>
      <div className="row">
        <span className="big">#{data.rank}</span>
        <span className={mvClass}>{moveLabel(data.move)}</span>
        <span>
          sa {data.total} players · {data.myScore} pts
        </span>
      </div>
      {data.gap === null ? null : (
        <p className="hint">
          {rankGapText({
            lead: data.gap.lead,
            by: data.gap.by,
            name: gapName,
            rank: data.gap.rank,
          })}
        </p>
      )}
      <div className="mini">
        {data.top3.map((q: { slot: Slot; total: number }, i: number): JSX.Element => (
          <span key={q.slot} className={isMe(q.slot) ? 'you' : undefined}>
            {`${i + 1} ${nicks[q.slot] ?? ''} ${q.total}`}
          </span>
        ))}
      </div>
    </div>
  );
}

export default RankCard;
