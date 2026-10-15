'use client';

import { useEffect, useRef } from 'react';
import type { JSX } from 'react';

export interface TimerBarProps {
  t0: number;
  dur: number;
  now: () => number;
}

// Demo reference/pila-demo.html line 337 (runBar): width transitions from
// 100% to 0% over the window. Mounting mid-window starts from the remaining
// fraction instead of restarting (spec section 8 timer bar).
export function TimerBar({ t0, dur, now }: TimerBarProps): JSX.Element {
  const barRef = useRef<HTMLElement | null>(null);
  const nowRef = useRef<() => number>(now);
  nowRef.current = now;

  useEffect(() => {
    const el: HTMLElement | null = barRef.current;
    if (el === null) return;
    const total: number = Math.max(0, dur);
    if (total <= 0) {
      el.style.transition = 'none';
      el.style.width = '0%';
      return;
    }
    const remaining: number = Math.min(Math.max(0, t0 + total - nowRef.current()), total);
    if (remaining <= 0) {
      el.style.transition = 'none';
      el.style.width = '0%';
      return;
    }
    el.style.transition = 'none';
    el.style.width = `${(remaining / total) * 100}%`;
    let raf1 = 0;
    let raf2 = 0;
    const begin = (): void => {
      el.style.transition = `width ${remaining}ms linear`;
      el.style.width = '0%';
    };
    if (typeof requestAnimationFrame === 'function') {
      raf1 = requestAnimationFrame((): void => {
        raf2 = requestAnimationFrame(begin);
      });
    } else {
      begin();
    }
    return (): void => {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      }
    };
  }, [t0, dur]);

  return (
    <div className="timer">
      <i ref={barRef} style={{ width: '100%' }} />
    </div>
  );
}

export default TimerBar;
