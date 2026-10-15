'use client';

import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import type { HostView } from '../../lib/contracts';
import { MIN_PLAYERS, MAX_PLAYERS } from '../../lib/protocol';
import { NEW_STRINGS, hostFeed } from '../../lib/copy';

export interface LobbyProps {
  view: HostView;
  error: string | null;
  onStart(): Promise<void>;
}

export function Lobby({ view, error, onStart }: LobbyProps): JSX.Element {
  const [origin, setOrigin] = useState('');
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const joinLink = origin === '' ? view.link : `${origin}/${view.code}`;
  return (
    <div className="screen">
      <div className="screen-bar">{NEW_STRINGS['hostLobbyTitle']}</div>
      <div className="pmain">
        <div className="join-head">
          <div>
            <span className="lbl">Room code</span>
            <div className="code">{view.code}</div>
          </div>
          <div className="count"><b>{view.players.length}</b> / {MAX_PLAYERS} players</div>
        </div>
        <div className="field">
          <span className="lbl">{NEW_STRINGS['hostJoinLinkLabel']}</span>
          <a href={joinLink}>{joinLink}</a>
        </div>
        <div className="field">
          <span className="lbl">{NEW_STRINGS['hostPlayersLabel']}</span>
          <div className="chips">
            {view.players.map((player) => <span key={player.slot} className="chip"><span className="nm">{player.nick}</span></span>)}
            {view.players.length === 0 ? <p className="msg">{NEW_STRINGS['hostWaitingPlayers']}</p> : null}
          </div>
        </div>
        <div className="feed">
          <span>{hostFeed('join')}</span>
        </div>
        <p className="msg">{NEW_STRINGS['hostKeepAwake']}</p>
        {error === null ? null : <p className="msg" role="alert">{error}</p>}
        <button className="btn" type="button" disabled={view.players.length < MIN_PLAYERS} onClick={() => void onStart()}>
          {NEW_STRINGS['hostStartLabel']}
        </button>
        <p className="hint">{NEW_STRINGS['hostMinimumPlayers'].replace('{count}', String(MIN_PLAYERS))}</p>
      </div>
    </div>
  );
}

export default Lobby;
