'use client';

import type { JSX } from 'react';
import type { HostView } from '../../lib/contracts';
import { NEW_STRINGS } from '../../lib/copy';
import { Top10 } from './Top10';

export interface IntermissionProps {
  view: HostView;
  onResume(): void;
}

export function Intermission({ view, onResume }: IntermissionProps): JSX.Element {
  return (
    <section className="screen intermission" aria-labelledby="intermission-title">
      <div className="pmain intermission-main">
        <div className="intermission-intro">
          <h1 id="intermission-title">{NEW_STRINGS.hostIntermissionTitle}</h1>
          <p>{NEW_STRINGS.hostIntermissionInfo}</p>
          <p>{NEW_STRINGS.hostIntermissionInstructions}</p>
          <button className="btn intermission-start" type="button" onClick={onResume}>
            {NEW_STRINGS.hostIntermissionStartLabel}
          </button>
        </div>
        <Top10 rows={view.top10} view={view} />
      </div>
    </section>
  );
}

export default Intermission;
