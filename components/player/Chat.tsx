'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import type { Slot } from '../../lib/types';
import { PACE } from '../../lib/protocol';
import { chatHeaderPreview, chatQuick } from '../../lib/copy';

export interface ChatMessage {
  slot: Slot; // -1 = system line (D42)
  text: string;
}

export interface ChatWindow {
  open: boolean;
  openAt: number;
  closesAt: number;
}

// Input shape for chatQuick (lib/copy.ts): the round/puzzle phase plus the
// names of the player's groupmates. `quick` also accepts prebuilt chips so
// the parent may pass either form.
export interface ChatQuickSpec {
  phase: 'round' | 'puzzle';
  mates: string[];
}

export interface ChatProps {
  messages: ChatMessage[];
  nicks: string[];
  meSlot: Slot;
  window: ChatWindow;
  hostOn: boolean;
  quick: string[] | ChatQuickSpec;
  onSend: (text: string) => boolean;
  autoOpenKey: unknown;
  serverNow?: number;
}

// Focus outlines live here (scoped CSS) because player.css/globals.css have
// no focus rules for the chat controls; gold matches globals.css.
const FOCUS_CSS =
  '.chat-h:focus-visible,.chat-q button:focus-visible,' +
  '.chat-f input:focus-visible,.chat-f button:focus-visible' +
  '{outline:3px solid var(--gold);outline-offset:2px}';

// Demo reference/pila-demo.html renderChat/chatQuick/sendChat (~424-480):
// collapsible .chat box, header with unread badge + preview, aria-live list
// with sys lines, quick chips, maxLength 80 input + Send. Mounted by
// PlayerApp only in round/puzzle phases; hidden entirely when !hostOn
// (spec section 8: closes when chat_toggle.on is false).
export function Chat({
  messages,
  nicks,
  meSlot,
  window,
  hostOn,
  quick,
  onSend,
  autoOpenKey,
  serverNow,
}: ChatProps): JSX.Element {
  // `serverNow` closes the controls at the D1 close lead. Cooldown and
  // group-gap refusals are still checked by usePlayer.sendChat.
  const live: boolean =
    hostOn &&
    window.open &&
    (serverNow === undefined || serverNow < window.closesAt - PACE.CHAT_CLOSE_LEAD_MS);
  const [open, setOpen] = useState<boolean>(false);
  const [unread, setUnread] = useState<number>(0);
  const [draft, setDraft] = useState<string>('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const seenRef = useRef<number | null>(null);
  const windowRef = useRef<ChatWindow>(window);
  windowRef.current = window;

  // Auto-open when autoOpenKey changes to a live window; collapse when it
  // changes to a closed one (the result arriving). Manual toggles are
  // untouched by any other render.
  useEffect(() => {
    const current = windowRef.current;
    setOpen(
      current.open &&
        (serverNow === undefined || serverNow < current.closesAt - PACE.CHAT_CLOSE_LEAD_MS),
    );
  }, [autoOpenKey, live]);

  // Unread badge: count others' (non-self, non-sys) arrivals while
  // collapsed, cleared on open (demo say(): unread++ only when !chatOpen).
  // The backlog present at mount is treated as already seen.
  useEffect(() => {
    if (seenRef.current === null) {
      seenRef.current = messages.length;
      return;
    }
    if (messages.length < seenRef.current) {
      seenRef.current = messages.length;
    }
    if (open) {
      seenRef.current = messages.length;
      if (unread !== 0) {
        setUnread(0);
      }
      return;
    }
    let n = 0;
    for (let i = seenRef.current; i < messages.length; i++) {
      const m: ChatMessage | undefined = messages[i];
      if (m !== undefined && m.slot !== -1 && m.slot !== meSlot) {
        n += 1;
      }
    }
    seenRef.current = messages.length;
    if (n > 0) {
      setUnread((u: number): number => u + n);
    }
  });

  // Keep the newest line visible (demo: scrollTop = scrollHeight).
  useEffect(() => {
    const el: HTMLDivElement | null = listRef.current;
    if (el !== null) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, open]);

  const chips: string[] = Array.isArray(quick) ? quick : chatQuick(quick);

  let last: { n: string; t: string } | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m: ChatMessage | undefined = messages[i];
    if (m !== undefined && m.slot !== -1) {
      last = { n: nicks[m.slot] ?? '', t: m.text };
      break;
    }
  }
  const preview: string = chatHeaderPreview({ hostOn, live, last });

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!live) {
      return;
    }
    if (onSend(draft)) {
      setDraft('');
    }
  };
  const sendQuick = (text: string): void => {
    if (!live) {
      return;
    }
    onSend(text);
  };

  return (
    <div className={open ? 'chat open' : 'chat'} hidden={!hostOn}>
      <style>{FOCUS_CSS}</style>
      <button
        type="button"
        className="chat-h"
        aria-expanded={open}
        onClick={(): void => setOpen((o: boolean): boolean => !o)}
      >
        <span>Chat ng grupo</span>
        <span className="cbadge">{unread > 0 ? unread : ''}</span>
        <span className="cprev">{preview}</span>
        <span aria-hidden="true">{open ? '▼' : '▲'}</span>
      </button>
      <div className="chat-b">
        <div ref={listRef} className="chat-l" aria-live="polite">
          {messages.length === 0 ? (
            <div className="cm sys">Wala pang chat</div>
          ) : (
            messages.map((m: ChatMessage, i: number): JSX.Element => {
              if (m.slot === -1) {
                return (
                  <div key={i} className="cm sys">
                    {m.text}
                  </div>
                );
              }
              if (m.slot === meSlot) {
                return (
                  <div key={i} className="cm me">
                    {m.text}
                  </div>
                );
              }
              return (
                <div key={i} className="cm">
                  <b>{nicks[m.slot] ?? ''}</b>
                  {m.text}
                </div>
              );
            })
          )}
        </div>
        <div className="chat-q">
          {chips.map((q: string, i: number): JSX.Element => (
            <button key={i} type="button" disabled={!live} onClick={(): void => sendQuick(q)}>
              {q}
            </button>
          ))}
        </div>
        <form className="chat-f" autoComplete="off" onSubmit={submit}>
          <input
            type="text"
            value={draft}
            maxLength={PACE.CHAT_MAX}
            placeholder={live ? 'Mag-type sa grupo mo' : 'Sarado muna ang chat'}
            disabled={!live}
            aria-label="Mag-type sa grupo mo"
            onChange={(e): void => setDraft(e.target.value)}
          />
          <button type="submit" disabled={!live}>
            Send
          </button>
        </form>
      </div>
    </div>
  );
}

export default Chat;
