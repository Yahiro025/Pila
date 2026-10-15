'use client';

import type { JSX } from 'react';
import type { HostView } from '../../lib/contracts';
import type { AssetName } from '../../lib/assets';
import { avatarFor } from '../../lib/assets';
import { FINAL } from '../../lib/copy';
import { GNAMES } from '../../lib/protocol';
import { Art } from '../Art';

export interface PodiumProps {
  view: HostView;
}

function groupName(g: number): string {
  return g >= 0 && g < GNAMES.length ? GNAMES[g]! : 'Grupo ' + String(g + 1);
}

// Wave 4 (D31): the crown art that sits above a podium place. The pods stay pure CSS.
function crownFor(place: 1 | 2 | 3): AssetName {
  if (place === 1) return 'rank/crown-1';
  if (place === 2) return 'rank/crown-2';
  return 'rank/crown-3';
}

export function Podium({ view }: PodiumProps): JSX.Element {
  const podium = view.podium ?? [];
  const first = podium[0];
  const second = podium[1];
  const third = podium[2];
  const rankAt = (index: number): number => {
    const row = podium[index];
    if (row === undefined) return index + 1;
    let rank = 1;
    for (let i = 0; i < index; i++) {
      if (podium[i]?.total !== row.total) rank = i + 2;
    }
    return rank;
  };
  return (
    <div className="screen">
      <div className="pmain" style={{ maxWidth: 'none', width: 'auto', margin: 0 }}>
      <div className="rhead">
        <b>Final na ranking ng mga player</b>
        <span className="tag hot">{view.players.length} players</span>
      </div>
      <div className="podium">
        {second === undefined ? null : (
          <div className="pod p2">
            <Art name={crownFor(2)} className="art-crown" />
            <b>
              <Art name={avatarFor(second.slot)} width={64} height={64} className="art-avatar pod" />
              {second.nick}
            </b>
            <small>{groupName(second.group)}</small>
            <div className="bar">{rankAt(1)}</div>
            <small>{second.total} pts</small>
          </div>
        )}
        {first === undefined ? null : (
          <div className="pod p1">
            <Art name={crownFor(1)} className="art-crown" />
            <b>
              <Art name={avatarFor(first.slot)} width={64} height={64} className="art-avatar pod" />
              {first.nick}
            </b>
            <small>{groupName(first.group)}</small>
            <div className="bar">{rankAt(0)}</div>
            <small>{first.total} pts</small>
          </div>
        )}
        {third === undefined ? null : (
          <div className="pod p3">
            <Art name={crownFor(3)} className="art-crown" />
            <b>
              <Art name={avatarFor(third.slot)} width={64} height={64} className="art-avatar pod" />
              {third.nick}
            </b>
            <small>{groupName(third.group)}</small>
            <div className="bar">{rankAt(2)}</div>
            <small>{third.total} pts</small>
          </div>
        )}
      </div>
      {FINAL.host.map((line: string, i: number) =>
        i === 0 ? (
          <p key={i} className="closing">
            {line}
          </p>
        ) : (
          <p key={i} className="msg">
            {line}
          </p>
        ),
      )}
      </div>
    </div>
  );
}

export default Podium;
