'use client';

import type { JSX } from 'react';
import type { Slot } from '../../lib/types';
import { LineView } from './LineView';

export interface TandaanProps {
  order: Slot[];
  nicks: string[];
  meSlot?: Slot;
  tickets?: Record<Slot, number>;
  remainingMs: number;
  perStepMs: number;
}

// The memorize countdown: the label form of the value the demo counts in
// reference/pila-demo.html line 568 (`Tandaan ang pila · c`) and the big number
// of demo 699. PlayerApp reuses it for the step tag, Tandaan for the big card.
export function memorizeCount(remainingMs: number, perStepMs: number): number {
  return perStepMs > 0 ? Math.max(1, Math.ceil(remainingMs / perStepMs)) : 1;
}

// Demo reference/pila-demo.html line 699 (line + `Tandaan ang pila` +
// the big countdown + `Magsisimula na ang galaw`). The countdown is
// ceil(remainingMs / perStepMs), showing 4, 3, 2, 1 across the memorize
// window; the parent derives the times from payload fields.
export function Tandaan({ order, nicks, meSlot, tickets, remainingMs, perStepMs }: TandaanProps): JSX.Element {
  const cd: number = memorizeCount(remainingMs, perStepMs);
  return (
    <>
      <LineView order={order} nicks={nicks} meSlot={meSlot} tickets={tickets} />
      <h3>Tandaan ang pila</h3>
      <div className="ticket">
        <div className="big">{cd}</div>
        <span>Magsisimula na ang galaw</span>
      </div>
    </>
  );
}

export default Tandaan;
