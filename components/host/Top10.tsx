'use client';

import type { JSX } from 'react';
import type { HostView } from '../../lib/contracts';
import { avatarFor } from '../../lib/assets';
import { GNAMES } from '../../lib/protocol';
import { rankBoardLabel } from '../../lib/host-banners';
import { Art } from '../Art';

export type Top10Row = HostView['top10'][number];

export interface Top10Props {
  rows: Top10Row[];
  // Demo 391/405 (D31-safe: optional, so a caller that has no view keeps the
  // wave-2 label). `Ranking pagkatapos ng Round n` / `Puzzle n` after a result.
  view?: Pick<HostView, 'phase' | 'step' | 'r'>;
}

function groupName(g: number): string {
  return g >= 0 && g < GNAMES.length ? GNAMES[g]! : 'Grupo ' + String(g + 1);
}

export function Top10({ rows, view }: Top10Props): JSX.Element {
  return (
    <div>
      <span className="lbl">{view === undefined ? 'Ranking ng mga player' : rankBoardLabel(view)}</span>
      <div className="rkb">
        {rows.map((r) => (
          <div key={r.slot} className="gt">
            <em>{r.rank}</em>
            <Art name={avatarFor(r.slot)} width={24} height={24} className="art-avatar" />
            <b>{r.nick}</b>
            <small className="gtg">{groupName(r.group)}</small>
            {r.mv > 0 ? (
              <small className="mv up">▲{r.mv}</small>
            ) : r.mv < 0 ? (
              <small className="mv dn">▼{Math.abs(r.mv)}</small>
            ) : null}
            <span>{r.total}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default Top10;
