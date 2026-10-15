'use client';

import type { JSX } from 'react';
import type { HostView } from '../../lib/contracts';
import { ROUNDS } from '../../lib/protocol';
import { hostFeed } from '../../lib/copy';
import { hostStepTag, roundBanner } from '../../lib/host-banners';
import { TimerBar } from '../player/TimerBar';
import { GroupCard } from './GroupCard';
import { Top10 } from './Top10';

export interface RoundViewProps {
  view: HostView;
}

export function RoundView({ view }: RoundViewProps): JSX.Element {
  const banner = roundBanner(view);
  const nicks: string[] = [];
  for (const p of view.players) {
    nicks[p.slot] = p.nick;
  }
  const feed: string = view.step === 'memorize' ? hostFeed('tandaan') : hostFeed(view.step);
  const timerNow = (): number => view.serverNow ?? view.timer?.t0 ?? 0;
  return (
    <div className="screen">
      <div className="pmain" style={{ maxWidth: 'none', width: 'auto', margin: 0 }}>
        <div className="rhead">
          <b>
            Round {view.r + 1} / {ROUNDS}
          </b>
          <span className="tag hot">{hostStepTag(view)}</span>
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
        {banner === null ? null : (
          <div className={banner.good ? 'banner good' : 'banner bad'}>
            <b>{banner.title}</b>
            {banner.body}
          </div>
        )}
        <div className="glanes">
          {view.groups.map((g) => (
            <GroupCard key={g.g} group={g} example={g.g === view.exampleGroup} nicks={nicks} />
          ))}
        </div>
        <Top10 rows={view.top10} view={view} />
      </div>
    </div>
  );
}

export default RoundView;
