'use client';

import type { FormEvent, JSX } from 'react';
import type { PlayerState } from '../../lib/types';
import { joinErrorCard } from '../../lib/copy';

export interface JoinProps {
  nick: string;
  error: PlayerState['joinError'];
  joining: boolean;
  onChange: (nick: string) => void;
  onJoin: () => void;
}

// Demo reference/pila-demo.html line 688 (join form) and line 686
// (the overflow card reused here for the `full` error via joinErrorCard).
export function Join({ nick, error, joining, onChange, onJoin }: JoinProps): JSX.Element {
  const card = error === undefined ? null : joinErrorCard(error);
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    onJoin();
  };
  return (
    <>
      <h3>Sumali sa pila</h3>
      <form className="field" autoComplete="off" onSubmit={submit}>
        <label htmlFor="nick">Nickname</label>
        <input
          type="text"
          id="nick"
          maxLength={12}
          value={nick}
          onChange={(e): void => {
            onChange(e.target.value);
          }}
        />
        <button
          className="btn"
          type="submit"
          disabled={joining}
          style={{ padding: '14px', fontSize: '17px', marginTop: '6px' }}
        >
          Sumali
        </button>
      </form>
      <p className="hint">Walang login. Nickname lang.</p>
      {card === null ? null : (
        <>
          <h3>{card.title}</h3>
          {card.body === undefined ? null : (
            <div className="result no">
              <p>{card.body}</p>
              {card.hint === undefined ? null : <p className="hint">{card.hint}</p>}
            </div>
          )}
        </>
      )}
    </>
  );
}

export default Join;
