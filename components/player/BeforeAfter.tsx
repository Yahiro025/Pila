'use client';

import type { JSX } from 'react';
import type { Slot } from '../../lib/types';

export interface BeforeAfterProps {
  before: Slot[];
  after: Slot[];
  nicks: string[];
  flagSlot?: Slot;
}

// Demo reference/pila-demo.html line 303 (baHTML) with rowHTML DATI/NGAYON.
export function BeforeAfter({ before, after, nicks, flagSlot }: BeforeAfterProps): JSX.Element {
  return (
    <div className="ba">
      <div className="mini">
        <span className="tagx">DATI</span>
        {before.map((slot: Slot): JSX.Element => (
          <span key={slot} className={slot === flagSlot ? 'you' : undefined}>
            {nicks[slot] ?? ''}
          </span>
        ))}
      </div>
      <div className="mini">
        <span className="tagx">NGAYON</span>
        {after.map((slot: Slot): JSX.Element => (
          <span key={slot} className={slot === flagSlot ? 'you' : undefined}>
            {nicks[slot] ?? ''}
          </span>
        ))}
      </div>
    </div>
  );
}

export default BeforeAfter;
