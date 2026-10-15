'use client';

import type { JSX } from 'react';
import type { HostView } from '../../lib/contracts';
import { NEW_STRINGS } from '../../lib/copy';

export interface ControlsProps {
  view: HostView;
  onPause(): void;
  onResume(): void;
  onSkip(): void;
  onToggleChat(): void;
  onReset(): Promise<void>;
}

export function Controls({ view, onPause, onResume, onSkip, onToggleChat, onReset }: ControlsProps): JSX.Element {
  const paused = view.paused || view.pauseRequested;
  const pauseLabel = view.paused ? NEW_STRINGS['hostResumeLabel'] : view.pauseRequested ? NEW_STRINGS['hostPausePendingLabel'] : NEW_STRINGS['hostPauseLabel'];
  // During the break the engine ignores Pause and Skip anyway (skip() returns early), so they are
  // hidden; the host's only action is starting the next game.
  const waiting = view.awaitingNext === true;
  return (
    <nav className="hctl" aria-label="Kontrol ng host">
      {waiting ? (
        <button className="btn" type="button" onClick={onResume}>{NEW_STRINGS['hostNextGameLabel']}</button>
      ) : (
        <>
          <button className="btn ghost" type="button" onClick={paused ? onResume : onPause} disabled={view.pauseRequested && !view.paused}>
            {pauseLabel}
          </button>
          <button className="btn ghost" type="button" onClick={onSkip}>{NEW_STRINGS['hostSkipLabel']}</button>
        </>
      )}
      <button className="btn ghost" type="button" onClick={onToggleChat}>Chat: {view.chatOn ? 'ON' : 'OFF'}</button>
      <button className="btn ghost" type="button" onClick={() => void onReset()}>{NEW_STRINGS['hostResetLabel']}</button>
    </nav>
  );
}

export default Controls;
