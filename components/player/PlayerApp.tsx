'use client';

import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { PlayerState, Slot } from '../../lib/types';
import { GNAMES, PACE, T } from '../../lib/protocol';
import { NEW_STRINGS, STEP_TAG } from '../../lib/copy';
import { chatWindow } from '../../lib/player-state';
import { usePlayer } from '../../lib/usePlayer';
import { Join } from './Join';
import { Waiting } from './Waiting';
import type { WaitingGroup } from './Waiting';
import { RoleCard } from './RoleCard';
import { Tandaan, memorizeCount } from './Tandaan';
import { Galaw } from './Galaw';
import { Accuse } from './Accuse';
import { Result } from './Result';
import { Puzzle } from './Puzzle';
import { Final } from './Final';
import { Chat } from './Chat';
import './player.css';

function matesOf(state: PlayerState): string[] {
  const g = state.g;
  if (g === undefined || g < 0 || state.slot === undefined) return [];
  return state.grp.flatMap((group, slot) => group === g && slot !== state.slot ? [state.nicks[slot] ?? ''] : []);
}

function ticketNumbers(order: Slot[]): Record<Slot, number> {
  const tickets: Record<Slot, number> = {};
  order.forEach((slot, index) => { tickets[slot] = index + 1; });
  return tickets;
}

// Demo reference/pila-demo.html 689-690: the waiting card shows the player's
// place in his group (`pos`, 1-based, in arrival order) and the group's
// mini-line. The roster arrives with `start`/`sync` (D5: no `sync` in the
// lobby), so this is undefined until the host starts.
function waitingGroupOf(state: PlayerState): WaitingGroup | undefined {
  const slot = state.slot;
  const g = state.g;
  if (slot === undefined || g === undefined || g < 0 || state.grp.length === 0) return undefined;
  const members: Slot[] = [];
  state.grp.forEach((group, s) => { if (group === g) members.push(s); });
  if (members.length === 0) return undefined;
  const index = members.indexOf(slot);
  return {
    name: GNAMES[g] ?? String(g),
    pos: index < 0 ? members.length : index + 1,
    line: members.map((s) => ({ slot: s, nick: state.nicks[s] ?? '' })),
  };
}

export function PlayerApp({ code }: { code: string }): JSX.Element {
  const player = usePlayer(code);
  const { state, screen, now } = player;
  const [joining, setJoining] = useState(false);
  const [nickDraft, setNickDraft] = useState(state.nick);
  const [localCut, setLocalCut] = useState<'cut' | 'bluff' | null>(null);
  const currentNow = now();
  const window = chatWindow(state, currentNow);
  const chatUiWindow = {
    ...window,
    open: window.open && currentNow < window.closesAt - PACE.CHAT_CLOSE_LEAD_MS,
  };
  const g = state.g;
  const groupName = g === undefined || g < 0 ? '' : GNAMES[g] ?? String(g);
  const roundLine =
    state.phase !== 'round'
      ? ''
      : groupName === ''
        ? `Round ${state.r + 1} / 3`
        : `Round ${state.r + 1} / 3 · Grupo ${groupName}`;
  // Demo 568/699: the memorize countdown is ceil(remaining / per step) over the
  // role + memorize window, so the step tag counts 4, 3, 2, 1 like the demo.
  const memorizeRemaining = Math.max(0, state.wr + state.wa - (currentNow - state.t0));
  const memorizePerStep = state.wa / T.MEMORIZE_STEPS;
  const waitingGroup = waitingGroupOf(state);
  const waitingPlayers = state.nicks.length > 0 ? state.nicks.length : undefined;

  useEffect(() => setNickDraft(state.nick), [state.nick]);
  useEffect(() => setLocalCut(null), [state.r]);

  const join = (): void => {
    if (joining) return;
    setJoining(true);
    void player.join(nickDraft).finally(() => setJoining(false));
  };

  let content: JSX.Element;
  switch (screen) {
    case 'join':
    case 'closed':
    case 'full':
      content = <Join nick={nickDraft} error={state.joinError} joining={joining} onChange={setNickDraft} onJoin={join} />;
      break;
    case 'wait':
      content = <Waiting nick={state.nick} slot={state.slot} group={waitingGroup} players={waitingPlayers} />;
      break;
    case 'role':
      content = state.role === undefined ? <h3>Maghintay...</h3> : <RoleCard role={state.role} mates={matesOf(state)} />;
      break;
    case 'tandaan': {
      content = <Tandaan order={state.order} nicks={state.nicks} meSlot={state.slot} tickets={ticketNumbers(state.order)} remainingMs={memorizeRemaining} perStepMs={memorizePerStep} />;
      break;
    }
    case 'galaw': {
      const line = state.line?.r === state.r ? state.line : undefined;
      const done = state.answered ? (line !== undefined ? 'cut' : localCut ?? 'bluff') : line !== undefined ? 'cut' : null;
      content = <Galaw role={state.role ?? 'I'} order={state.order} nicks={state.nicks} meSlot={state.slot} tickets={ticketNumbers(state.order)} line={line} onCut={(at) => { setLocalCut('cut'); player.cut(at); }} onBluff={() => { setLocalCut('bluff'); player.bluff(); }} done={done} />;
      break;
    }
    case 'accuse':
      content = <Accuse state={state} nicks={state.nicks} onAccuse={player.accuse} now={now} />;
      break;
    case 'result':
      content = <Result state={state} />;
      break;
    case 'pwatch':
    case 'panswer':
    case 'presult':
      content = <Puzzle state={state} nicks={state.nicks} now={currentNow} onAnswer={player.answer} />;
      break;
    case 'final':
      content = <Final state={state} />;
      break;
  }

  const gamePhase = state.phase === 'round' || state.phase === 'puzzle';
  const quickPhase = state.phase === 'puzzle' ? 'puzzle' : 'round';
  const autoOpenKey = `${state.phase}:${state.r}:${state.p}:${state.step}:${chatUiWindow.open}`;
  const syncClass = state.connection === 'down' ? 'btn sync prominent' : 'btn sync';

  return (
    <div className="player">
      <section className="pscreen">
        <header className="pbar">
          <span>{state.nick || `Room ${code}`}</span>
          <span className="sc">{state.myScore} pts</span>
        </header>
        <main className="pmain" aria-live="polite">
          {/* Demo 693 prints `Round n / 3 · Grupo X` once, at the top of the
              screen (`lab`); the screens below it must not repeat it. */}
          {roundLine === '' ? null : <p className="eyebrow">{roundLine}</p>}
          {screen === 'role' ? <p className="eyebrow">{STEP_TAG.role}</p> : null}
          {screen === 'tandaan' ? <p className="eyebrow">{STEP_TAG.tandaan(memorizeCount(memorizeRemaining, memorizePerStep))}</p> : null}
          {screen === 'galaw' ? <p className="eyebrow">{STEP_TAG.galaw}</p> : null}
          {screen === 'accuse' ? <p className="eyebrow">{STEP_TAG.accuse}</p> : null}
          {screen === 'result' ? <p className="eyebrow">{STEP_TAG.result}</p> : null}
          {screen === 'pwatch' || screen === 'panswer' ? <p className="eyebrow">{STEP_TAG.watch}</p> : null}
          {state.awaitingNextGame ? <p className="banner good" role="status">{NEW_STRINGS.playerIntermissionWaiting}</p> : null}
          {content}
        </main>
        {gamePhase ? (
          <Chat
            messages={state.chat}
            nicks={state.nicks}
            meSlot={state.slot ?? -1}
            window={chatUiWindow}
            hostOn={state.chatOn}
            quick={{ phase: quickPhase, mates: matesOf(state) }}
            onSend={player.sendChat}
            autoOpenKey={autoOpenKey}
            serverNow={currentNow}
          />
        ) : null}
        <div className="sync-row">
          <button
            type="button"
            className={syncClass}
            style={state.connection === 'down' ? { backgroundColor: 'var(--alert)', color: 'var(--alert-ink)', fontWeight: 800 } : undefined}
            onClick={player.sync}
          >
            {NEW_STRINGS.syncButton}
          </button>
        </div>
      </section>
    </div>
  );
}

export default PlayerApp;
