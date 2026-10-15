'use client';

import type { JSX } from 'react';
import type { HostView } from '../../lib/contracts';
import { NEW_STRINGS } from '../../lib/copy';
import { Controls } from './Controls';
import { Lobby } from './Lobby';
import { Podium } from './Podium';
import { PuzzleView } from './PuzzleView';
import { RoundView } from './RoundView';

export interface HostShellProps {
  view: HostView | null;
  error: string | null;
  onStart(): Promise<void>;
  onPause(): void;
  onResume(): void;
  onSkip(): void;
  onToggleChat(): void;
  onReset(): Promise<void>;
}

// Wave 4 (D31): decorative backdrop class for the current phase/step (plan Section 11
// mapping). The class only paints a background in host.css; it never carries meaning
// and the 'role' step (and a missing view) deliberately keep the Wave 2 screen.
function backdropFor(view: HostView): string {
  if (view.phase === 'lobby') return 'bg-lobby';
  if (view.phase === 'final') return 'bg-results';
  if (view.phase === 'puzzle') return 'bg-clues';                       // watch, answer, result
  if (view.step === 'memorize' || view.step === 'galaw') return 'bg-lineup';
  if (view.step === 'accuse') return 'bg-accusation';
  if (view.step === 'result') return 'bg-results';
  return '';
}

export function HostShell(props: HostShellProps): JSX.Element {
  const { view } = props;
  const backdrop = view === null ? '' : backdropFor(view);
  // The break: the round phase is over and the host starts the puzzle phase himself. The class
  // keeps seeing the last round result (plus its Top 10) with this notice above the controls bar.
  const waiting = view !== null && view.awaitingNext === true;
  return (
    <main className={backdrop === '' ? 'host' : 'host ' + backdrop}>
      {view === null ? (
        <div className="screen"><div className="pmain"><p className="msg">{NEW_STRINGS['hostPreparing']}</p>{props.error === null ? null : <p className="msg" role="alert">{props.error}</p>}</div></div>
      ) : view.phase === 'lobby' ? (
        <Lobby view={view} error={props.error} onStart={props.onStart} />
      ) : view.phase === 'round' ? (
        <RoundView view={view} />
      ) : view.phase === 'puzzle' ? (
        <PuzzleView view={view} />
      ) : (
        <Podium view={view} />
      )}
      {waiting ? (
        <div className="banner good" role="status">
          <b>{NEW_STRINGS['hostNextGameBanner']}</b>
          {NEW_STRINGS['hostNextGameHint']}
        </div>
      ) : null}
      {view === null ? null : (
        <Controls view={view} onPause={props.onPause} onResume={props.onResume} onSkip={props.onSkip} onToggleChat={props.onToggleChat} onReset={props.onReset} />
      )}
    </main>
  );
}

export default HostShell;
