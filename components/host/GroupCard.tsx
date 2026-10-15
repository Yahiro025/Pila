'use client';

import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import type { HostView } from '../../lib/contracts';

export type HostGroup = HostView['groups'][number];

export interface GroupCardProps {
  group: HostGroup;
  example: boolean;
  nicks: string[];
}

export function GroupCard({ group, example, nicks }: GroupCardProps): JSX.Element {
  const previous = useRef<Map<number, number>>(new Map<number, number>());
  const moved = new Set<number>();
  group.order.forEach((slot: number, index: number): void => {
    const oldIndex = previous.current.get(slot);
    if (oldIndex !== undefined && oldIndex !== index) moved.add(slot);
  });
  useEffect((): void => {
    previous.current = new Map<number, number>(group.order.map((slot, index) => [slot, index]));
  }, [group.order]);
  const flagged: number | null =
    group.sumingit !== undefined && group.sumingit !== -1 ? group.sumingit : null;
  return (
    <div className={example ? 'gcard mine' : 'gcard'}>
      <div className="gname">
        <b>{group.name}</b>
        <span>
          {group.answered} / {group.of}
        </span>
      </div>
      <div className="chips">
        {group.order.map((slot: number, i: number) => {
          const nm: string = nicks[slot] ?? 'Slot ' + String(slot);
          const isFlag: boolean = flagged !== null && slot === flagged;
          const cls: string = ['chip', isFlag ? 'flag' : '', moved.has(slot) ? 'jump' : '']
            .filter(Boolean)
            .join(' ');
          return (
            <span key={slot} className={cls}>
              <span className="pos">{i + 1}</span>
              <span className="nm">{nm}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default GroupCard;
