'use client';

import type { JSX } from 'react';
import type { PlayerState, Slot } from '../../lib/types';
import { accuseText } from '../../lib/copy';
import { LineView } from './LineView';
import { TimerBar } from './TimerBar';

export interface AccuseProps {
  state: PlayerState;
  nicks: string[];
  onAccuse: (pick: Slot | -1) => void;
  now: () => number;
}

// Demo reference/pila-demo.html lines 709-712 (view() accuse branch).
// `Round n / 3 · Grupo X` (demo 693 `lab`) is printed once by PlayerApp, not
// here. The live "Sumagot na: x / N" count in the demo is unknowable to a real
// client (accuses go to the host via RPC and are never broadcast), so the
// count reflects only the player's own answer; N is the Inspector count
// (members minus one: the Sumingit knows it is the Sumingit, an Inspector
// assumes one exists among the others). Demo 712 puts the question bold INSIDE
// the hint paragraph; the Sumingit and answered branches use an h3 (710, 711).
export function Accuse({ state, nicks, onAccuse, now }: AccuseProps): JSX.Element {
  const g: number = state.g !== undefined && state.g >= 0 ? state.g : -1;
  const members: Slot[] = [];
  state.grp.forEach((group: number, slot: Slot): void => {
    if (g >= 0 && group === g) members.push(slot);
  });
  const me: Slot | undefined = state.slot;
  const role = state.role ?? 'I';
  const answered: boolean = state.answered;
  const of: number = Math.max(0, members.length - 1);
  const text = accuseText({ role, answered, answeredCount: answered ? 1 : 0, of });
  const order: Slot[] =
    state.line !== undefined && state.line.r === state.r ? state.line.order : state.order;
  const tickets: Record<Slot, number> = {};
  state.order.forEach((slot: Slot, i: number): void => {
    tickets[slot] = i + 1;
  });
  const others: Slot[] = members
    .filter((slot: Slot): boolean => slot !== me)
    .sort((a: Slot, b: Slot): number => (nicks[a] ?? '').localeCompare(nicks[b] ?? ''));
  // Demo 712: the Inspector who has not answered yet sees the question as a
  // bold lead-in of the hint paragraph instead of an h3.
  const inlineHeading: boolean = role === 'I' && !answered;

  return (
    <div>
      <TimerBar t0={state.t0} dur={state.dur} now={now} />
      <LineView order={order} nicks={nicks} meSlot={me} tickets={tickets} />
      {!inlineHeading && text.heading !== undefined ? <h3>{text.heading}</h3> : null}
      {inlineHeading ? (
        <p className="hint"><b>{text.heading}</b>{' '}{text.hint}</p>
      ) : (
        <p className="hint">{text.hint}</p>
      )}
      {role === 'I' && !answered ? (
        <div className="acc">
          {others.map((slot: Slot): JSX.Element => (
            <button
              key={slot}
              type="button"
              className="opt"
              onClick={(): void => {
                onAccuse(slot);
              }}
            >
              {nicks[slot] ?? ''}
            </button>
          ))}
          <button
            type="button"
            className="opt"
            style={{ gridColumn: '1/-1' }}
            onClick={(): void => {
              onAccuse(-1);
            }}
          >
            Walang sumingit
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default Accuse;
