'use client';

import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { Slot } from '../../lib/types';
import { Art } from '../Art';

// Demo reference/pila-demo.html lines 300-319 (LineView) and the player
// slot wrapper line 300: pslot > plabels (FRONT ... REAR) + chips.
export interface LineViewProps {
  order: Slot[];
  nicks: string[];
  meSlot?: Slot;
  flagSlot?: Slot;
  selectedSlot?: Slot;
  tickets?: Record<Slot, number>;
  onPick?: (slot: Slot) => void;
}

interface LeavingChip {
  slot: Slot;
  name: string;
  label: string;
}

export function LineView({
  order,
  nicks,
  meSlot,
  flagSlot,
  selectedSlot,
  tickets,
  onPick,
}: LineViewProps): JSX.Element {
  const prevIndex = useRef<Map<Slot, number>>(new Map<Slot, number>());
  const [leaving, setLeaving] = useState<LeavingChip[]>([]);

  // Demo paint(): a chip jumps when its index changed since the last render.
  const jumped = new Set<Slot>();
  order.forEach((slot: Slot, i: number): void => {
    const prev: number | undefined = prevIndex.current.get(slot);
    if (prev !== undefined && prev !== i) jumped.add(slot);
  });

  // Demo remove(): the chip keeps a `leave` class for 380 ms before removal.
  useEffect(() => {
    const seen = new Set<Slot>(order);
    const gone: LeavingChip[] = [];
    prevIndex.current.forEach((idx: number, slot: Slot): void => {
      if (!seen.has(slot)) {
        const ticket: number | undefined = tickets === undefined ? undefined : tickets[slot];
        gone.push({
          slot,
          name: nicks[slot] ?? '',
          label: ticket === undefined ? `${idx + 1}` : `#${ticket}`,
        });
      }
    });
    prevIndex.current = new Map<Slot, number>(
      order.map((slot: Slot, i: number): [Slot, number] => [slot, i]),
    );
    if (gone.length === 0) {
      setLeaving((prev: LeavingChip[]): LeavingChip[] => {
        if (prev.length === 0) return prev;
        const kept: LeavingChip[] = prev.filter((c: LeavingChip): boolean => !seen.has(c.slot));
        return kept.length === prev.length ? prev : kept;
      });
      return;
    }
    setLeaving((prev: LeavingChip[]): LeavingChip[] => {
      const still: LeavingChip[] = prev.filter((c: LeavingChip): boolean => !seen.has(c.slot));
      const known = new Set<Slot>(still.map((c: LeavingChip): Slot => c.slot));
      for (const c of gone) {
        if (!known.has(c.slot)) {
          still.push(c);
          known.add(c.slot);
        }
      }
      return still;
    });
    const goneSlots = new Set<Slot>(gone.map((c: LeavingChip): Slot => c.slot));
    const timer: number = window.setTimeout((): void => {
      setLeaving((prev: LeavingChip[]): LeavingChip[] =>
        prev.filter((c: LeavingChip): boolean => !goneSlots.has(c.slot)),
      );
    }, 380);
    return (): void => {
      window.clearTimeout(timer);
    };
  }, [order, nicks, tickets]);

  const chipClass = (slot: Slot): string => {
    let cls = 'chip';
    if (slot === meSlot) cls += ' me';
    if (slot === flagSlot) cls += ' flag';
    if (slot === selectedSlot) cls += ' sel';
    if (jumped.has(slot)) cls += ' jump';
    return cls;
  };

  const chipLabel = (slot: Slot, i: number): string => {
    const ticket: number | undefined = tickets === undefined ? undefined : tickets[slot];
    // D41: rounds show the base-order ticket (#t), puzzles show the position.
    return ticket === undefined ? `${i + 1}` : `#${ticket}`;
  };

  return (
    <div className={onPick === undefined ? 'pslot' : 'pslot pick'}>
      <div className="plabels">
        <Art name="props/sign-front" width={19} height={28} />
        <b>FRONT</b>
        <span className="tkt">bilang = TICKET</span>
        <b>REAR</b>
        <Art name="props/sign-rear" width={21} height={28} />
      </div>
      <div className="chips">
        {order.map((slot: Slot, i: number): JSX.Element =>
          onPick === undefined ? (
            <div key={slot} className={chipClass(slot)} style={{ order: i }}>
              <span className="pos">{chipLabel(slot, i)}</span>
              <span className="nm">{nicks[slot] ?? ''}</span>
            </div>
          ) : (
            <button
              key={slot}
              type="button"
              className={chipClass(slot)}
              style={{ order: i }}
              onClick={(): void => {
                onPick(slot);
              }}
              aria-pressed={slot === selectedSlot}
            >
              <span className="pos">{chipLabel(slot, i)}</span>
              <span className="nm">{nicks[slot] ?? ''}</span>
            </button>
          ),
        )}
        {leaving.map((c: LeavingChip): JSX.Element => (
          <div key={`leave-${c.slot}`} className="chip leave">
            <span className="pos">{c.label}</span>
            <span className="nm">{c.name}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default LineView;
