'use client';

import type { JSX } from 'react';
import type { Slot } from '../../lib/types';
import type { AssetName } from '../../lib/assets';
import { avatarFor } from '../../lib/assets';
import type { RankCardData } from '../../lib/rankcard';
import { moveLabel, rankGapText } from '../../lib/copy';
import { Art } from '../Art';

export interface RankCardProps {
  label: string;
  data: RankCardData;
  nicks: string[];
  meSlot?: Slot;
}

interface ArtSpec {
  name: AssetName;
  w: number;
  h: number;
}

// Task 4.1 (D31): decorative move marker beside the move chip and a 24 px
// avatar on every top-3 row. Both are optional: a missing asset removes the
// image and leaves the card exactly as it was.
const MOVE_UP: ArtSpec = { name: 'rank/rank-up', w: 22, h: 24 };
const MOVE_DOWN: ArtSpec = { name: 'rank/rank-down', w: 21, h: 24 };
const AVATAR_PX = 24;

// Demo reference/pila-demo.html lines 408-414 (rankCardHTML).
export function RankCard({ label, data, nicks, meSlot }: RankCardProps): JSX.Element {
  const mvClass: string = data.move > 0 ? 'mv up' : data.move < 0 ? 'mv dn' : 'mv';
  const gapName: string = data.gap === null ? '' : (nicks[data.gap.slot] ?? '');
  const isMe = (slot: Slot): boolean => meSlot !== undefined && slot === meSlot;
  const moveArt: ArtSpec | undefined =
    data.move > 0 ? MOVE_UP : data.move < 0 ? MOVE_DOWN : undefined;

  return (
    <div className="rkcard">
      <span className="hint">Ranking pagkatapos ng {label}</span>
      <div className="row">
        <span className="big">#{data.rank}</span>
        {moveArt === undefined ? null : (
          <Art name={moveArt.name} width={moveArt.w} height={moveArt.h} />
        )}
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
            <Art name={avatarFor(q.slot)} width={AVATAR_PX} height={AVATAR_PX} />
            {`${i + 1} ${nicks[q.slot] ?? ''} ${q.total}`}
          </span>
        ))}
      </div>
    </div>
  );
}

export default RankCard;
