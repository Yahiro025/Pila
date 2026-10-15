'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { FormEvent, JSX } from 'react';
import { NEW_STRINGS } from '../lib/copy';
import '../components/player/player.css';

export default function Home(): JSX.Element {
  const router = useRouter();
  const [code, setCode] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    if (cleanCode !== '') router.push(`/${encodeURIComponent(cleanCode)}`);
  };

  return (
    <main className="player">
      <section className="pscreen">
        <main className="pmain">
          <h1>Pila</h1>
          <form className="field" autoComplete="off" onSubmit={submit}>
            <label htmlFor="room-code">{NEW_STRINGS.rootJoinTitle}</label>
            <input
              id="room-code"
              type="text"
              maxLength={4}
              value={code}
              aria-label={NEW_STRINGS.rootJoinTitle}
              onChange={(event): void => setCode(event.target.value.toUpperCase())}
            />
            <button className="btn" type="submit" disabled={code.trim() === ''}>Sumali</button>
          </form>
        </main>
      </section>
    </main>
  );
}
