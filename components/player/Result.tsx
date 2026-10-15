'use client';

import type { JSX } from 'react';
import type { PlayerState, Slot } from '../../lib/types';
import type { ResultPayload } from '../../lib/protocol';
import type { AssetName } from '../../lib/assets';
import { buildRankCard } from '../../lib/rankcard';
import type { RankCardData } from '../../lib/rankcard';
import { fifoLines, resultLog, resultReveal, roundTitle, ruleLine } from '../../lib/copy';
import { Art } from '../Art';
import { BeforeAfter } from './BeforeAfter';
import { RankCard } from './RankCard';

export interface ResultProps {
  state: PlayerState;
}

interface ArtSpec {
  name: AssetName;
  w: number;
  h: number;
}

// Task 4.1 (D31): small decorative badges beside the result title. Fair round
// when `result.s[g] === -1`; wrong-hunch when I am an Inspector with a
// negative delta and the round was not fair. Both are skipped when the round
// data is missing, and the screen is unchanged when the image fails to load.
const FAIR_BADGE: ArtSpec = { name: 'badges/role-walang-sumingit', w: 30, h: 32 };
const WRONG_BADGE: ArtSpec = { name: 'badges/role-maling-hinala', w: 29, h: 32 };

function fmtDelta(d: number): string {
  if (d > 0) return '+' + String(d);
  if (d < 0) return '−' + String(Math.abs(d));
  return '0';
}

// Demo reference/pila-demo.html line 718 (view() result branch) with
// D18 (complete FIFO lines at once), D19 (Tama counts derived from
// result.d / result.s) and D33 (Dati/Ngayon strip only after a cut).
// `Round n / 3 · Grupo X` (demo 693 `lab`) is printed once by PlayerApp, not
// here.
export function Result({ state }: ResultProps): JSX.Element {
  const result: ResultPayload | undefined = state.roundResult;
  if (result === undefined) {
    return (
      <div>
        <h3>Maghintay...</h3>
      </div>
    );
  }
  const me: Slot | undefined = state.slot;
  const g: number = state.g !== undefined && state.g >= 0 ? state.g : -1;
  const members: Slot[] = [];
  state.grp.forEach((group: number, slot: Slot): void => {
    if (g >= 0 && group === g) members.push(slot);
  });
  const sVal: number | undefined = result.s[g];
  const sumingit: Slot | -1 = sVal === undefined || sVal === -1 ? -1 : sVal;
  const fair: boolean = sumingit === -1;
  const iAmSumingit: boolean = me !== undefined && sumingit === me;
  const insp: boolean = !iAmSumingit;
  const d: number = me !== undefined ? (result.d[me] ?? 0) : 0;
  const inspectors: Slot[] = fair ? members.slice() : members.filter((s: Slot): boolean => s !== sumingit);
  const right: number = inspectors.filter((s: Slot): boolean => (result.d[s] ?? 0) > 0).length;
  const of: number = inspectors.length;
  const fooled: number = of - right;
  const line = state.line !== undefined && state.line.r === result.r ? state.line : undefined;
  const cut: boolean = line !== undefined;
  const title: string = roundTitle({
    insp,
    right: d > 0,
    answered: insp ? d !== 0 : false,
    cut,
    wrong: fooled,
  });
  const log: string = resultLog({ insp, d, fooled });
  const sumingitName: string = fair ? '' : (state.nicks[sumingit] ?? '');
  const reveal: string[] = resultReveal({ fair, cut, iAmSumingit, sumingitName, right, of });
  const rule: string = ruleLine(cut);
  const dot: number = rule.indexOf('. ');
  const ruleHead: string = dot < 0 ? rule : rule.slice(0, dot + 1);
  const ruleTail: string = dot < 0 ? '' : rule.slice(dot + 2);
  const frontSlot: Slot | undefined = state.order[0];
  const fifo: string[] = fifoLines({
    cut,
    cutterName: sumingitName,
    frontName: frontSlot === undefined ? '' : (state.nicks[frontSlot] ?? ''),
  });
  const card: RankCardData = buildRankCard(result.tot, result.mv, me ?? 0);
  const cls: string = d > 0 ? 'ok' : d < 0 ? 'no' : 'zero';
  const badge: ArtSpec | undefined =
    sVal === -1 ? FAIR_BADGE : sVal !== undefined && insp && d < 0 ? WRONG_BADGE : undefined;

  return (
    <div>
      <div className={`result ${cls}`}>
        <div className="pts">{fmtDelta(d)}</div>
        <b>
          {badge === undefined ? null : (
            <Art name={badge.name} width={badge.w} height={badge.h} />
          )}
          {title}
        </b>
        <span>{log}</span>
      </div>
      <RankCard label={`Round ${result.r + 1}`} data={card} nicks={state.nicks} meSlot={me} />
      {line === undefined ? (
        reveal[1] === undefined ? null : (
          <p className="hint">{reveal[1]}</p>
        )
      ) : (
        <BeforeAfter
          before={state.order}
          after={line.order}
          nicks={state.nicks}
          flagSlot={sumingit === -1 ? undefined : sumingit}
        />
      )}
      <p className="hint">{reveal[0]}</p>
      <p className="rule">
        <b>{ruleHead}</b>
        {ruleTail === '' ? null : ` ${ruleTail}`}
      </p>
      {fifo.length === 0 ? null : (
        <div className="fifo">
          <b>Tamang takbo ng pila</b>
          {fifo.map((t: string, i: number): JSX.Element => (
            <p key={i}>{t}</p>
          ))}
        </div>
      )}
    </div>
  );
}

export default Result;
