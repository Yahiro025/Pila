'use client';

import { useEffect } from 'react';
import type { JSX } from 'react';
import type { Role, Slot } from '../../lib/types';
import { galawText } from '../../lib/copy';
import { LineView } from './LineView';

export interface GalawProps {
  role: Role;
  order: Slot[];
  nicks: string[];
  meSlot?: Slot;
  tickets?: Record<Slot, number>;
  line?: { order: Slot[]; at: number; r: number };
  onCut: (at: number) => void;
  onBluff: () => void;
  done: 'cut' | 'bluff' | null;
}

// Demo reference/pila-demo.html lines 700-707: line 707 (Inspector
// `Panoorin ang pila`), line 705 (Sumingit options `Sa harap ni <name>`
// for indices 0..myIndex-1, index 0 labeled `(unahan)`, plus the
// `Huwag sumingit (mag-bluff)` button), line 702 (post-tap
// `Nakasingit ka!` / `Nag-bluff ka` heading and note). After a cut the
// line shows the cut result from `line`. Keys 1-4 pick the cut spot
// (D40); typing in an input is ignored. The round eyebrow
// (`Round n / 3 · Grupo X`, line 693) is rendered by the shell.
export function Galaw({ role, order, nicks, meSlot, tickets, line, onCut, onBluff, done }: GalawProps): JSX.Element {
  const shown: Slot[] = line === undefined ? order : line.order;
  const mine: number = meSlot === undefined ? -1 : order.indexOf(meSlot);
  const spots: Slot[] = role === 'S' && done === null ? order.slice(0, Math.max(0, mine)) : [];

  useEffect((): (() => void) | void => {
    if (role !== 'S' || done !== null) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key < '1' || e.key > '4') return;
      const target: EventTarget | null = e.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.isComposing) return;
      const t: number = Number(e.key) - 1;
      if (t < spots.length) onCut(t);
    };
    window.addEventListener('keydown', onKey);
    return (): void => {
      window.removeEventListener('keydown', onKey);
    };
  }, [role, done, spots.length, onCut]);

  if (role === 'I') {
    const text = galawText({ role: 'I', done: null });
    return (
      <>
        <LineView order={shown} nicks={nicks} meSlot={meSlot} tickets={tickets} />
        <h3>{text.heading}</h3>
        <p className="hint">{text.note}</p>
      </>
    );
  }

  if (done !== null) {
    const text = galawText({ role: 'S', done });
    return (
      <>
        <LineView order={shown} nicks={nicks} meSlot={meSlot} tickets={tickets} />
        <h3>{text.heading}</h3>
        <p className="hint">{text.note}</p>
      </>
    );
  }

  const text = galawText({ role: 'S', done: null });
  return (
    <>
      <LineView order={shown} nicks={nicks} meSlot={meSlot} tickets={tickets} />
      <p className="hint">
        <b>{text.heading}</b> {text.note}
      </p>
      <div className="opts">
        {spots.map((slot: Slot, t: number): JSX.Element => (
          <button
            key={slot}
            type="button"
            className="opt"
            onClick={(): void => {
              onCut(t);
            }}
          >
            <kbd>{t + 1}</kbd>
            {'Sa harap ni '}
            {nicks[slot] ?? ''}
            {t === 0 ? ' (unahan)' : ''}
          </button>
        ))}
        <button
          type="button"
          className="opt"
          style={{ justifyContent: 'center', color: 'var(--muted)' }}
          onClick={(): void => {
            onBluff();
          }}
        >
          Huwag sumingit (mag-bluff)
        </button>
      </div>
    </>
  );
}

export default Galaw;
