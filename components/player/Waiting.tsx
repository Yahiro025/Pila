'use client';

import type { JSX } from 'react';
import type { Slot } from '../../lib/types';
import { MAX_PLAYERS } from '../../lib/protocol';
import { waitingCard } from '../../lib/copy';

export interface WaitingLineEntry {
  slot: Slot;
  nick: string;
}

export interface WaitingGroup {
  name: string;
  pos: number;
  line: WaitingLineEntry[];
}

export interface WaitingProps {
  nick: string;
  slot?: Slot;
  /** Group data, once the lobby roster is known (see the note below). */
  group?: WaitingGroup;
  /** Roster size (SPEC §8 `count of players`) when it is known. */
  players?: number;
}

// Demo reference/pila-demo.html 690 (view(), phase 0, a joined player): the
// ticket `Pwesto mo sa Grupo <gname>` + `#<pos>` + `<pos-1> ang nauuna sa iyo
// sa grupo`, the group mini-line (`miniLine()`, demo 690/`miniLine`) and the
// hint `Hintayin ang host. Magsisimula ang Hanapin ang Sumingit.`
//
// The frozen protocol has no roster in the lobby: `you` and `start` carry the
// group (D5: a lobby `hello` gets no `sync`), so the card's group half appears
// as soon as the host starts sending `start` (Task 2.1 startGame sends `you`
// and `start` 1.5 s before `round_start`). Until then the screen shows the
// parts that are known: the nickname and the tip text. SPEC §8 `count of
// players` is the roster length, which is only known with that same roster; the
// host screen always shows the live count (Task 2.12).
export function Waiting({ nick, slot, group, players }: WaitingProps): JSX.Element {
  const card = group === undefined ? undefined : waitingCard({ group: group.name, pos: group.pos });
  return (
    <>
      <h3>Maghintay...</h3>
      {nick === '' ? null : <p className="hint">{nick}</p>}
      {card === undefined ? null : (
        <div className="ticket">
          <span className="hint">{card.label}</span>
          <div className="big">{card.big}</div>
          <span>{card.ahead}</span>
        </div>
      )}
      {group === undefined || group.line.length === 0 ? null : (
        <div className="mini">
          <span className="tagx">FRONT</span>
          {group.line.map((p: WaitingLineEntry, i: number): JSX.Element => (
            <span key={p.slot} className={p.slot === slot ? 'you' : undefined}>
              {String(i + 1) + ' ' + (p.slot === slot ? 'Ikaw' : p.nick)}
            </span>
          ))}
          <span className="tagx">REAR</span>
        </div>
      )}
      <p className="hint">Hintayin ang host. Magsisimula ang Hanapin ang Sumingit.</p>
      {players === undefined || players <= 0 ? null : (
        <div className="count"><b>{players}</b> / {MAX_PLAYERS} players</div>
      )}
    </>
  );
}

export default Waiting;
