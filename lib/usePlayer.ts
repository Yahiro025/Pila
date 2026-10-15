'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { BackendError } from './contracts';
import type { Action, PlayerState, Slot } from './types';
import { playerReducer, initialPlayer, screenFor, stepAt, chatWindow } from './player-state';
import type { PlayerAction, Screen } from './player-state';
import { canSend } from './chat-rules';
import { createBackend } from './backend';
import { createPlayerTransport } from './realtime';
import { getSupabase } from './supabase';
import { RealClock } from './clock';
import type { Backend, PlayerTransport } from './contracts';

type HookAction = PlayerAction | { type: 'replace'; state: PlayerState };

function reducer(state: PlayerState, action: HookAction): PlayerState {
  return action.type === 'replace' ? action.state : playerReducer(state, action);
}

function uuid(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function storageKey(code: string): string {
  return `pila:${code}`;
}

function savedIdentity(code: string): { pid: string; nick: string; joined: boolean } {
  try {
    const raw = window.localStorage.getItem(storageKey(code));
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const value = parsed as Record<string, unknown>;
        if (typeof value['pid'] === 'string' && value['pid'] !== '' && typeof value['nick'] === 'string') {
          return { pid: value['pid'], nick: value['nick'], joined: value['joined'] === true };
        }
      }
    }
  } catch {
    // Storage can be disabled or contain an unreadable value.
  }
  return { pid: uuid(), nick: '', joined: false };
}

function errorCode(error: unknown): NonNullable<PlayerState['joinError']> {
  if (error instanceof BackendError) {
    if (error.code === 'full') return 'full';
    if (error.code === 'closed') return 'closed';
    if (error.code === 'dup_nick') return 'dup_nick';
    if (error.code === 'no_room') return 'no_room';
    if (error.code === 'bad_nick') return 'bad_nick';
  }
  return 'network';
}

export function usePlayer(code: string): {
  state: PlayerState;
  screen: Screen;
  join(nick: string): Promise<void>;
  cut(at: number): void;
  bluff(): void;
  accuse(pick: Slot | -1): void;
  answer(i: number): void;
  sendChat(text: string): boolean;
  sync(): void;
  now(): number;
} {
  const normalizedCode = code.toUpperCase();
  const [state, dispatch] = useReducer(reducer, undefined, () => initialPlayer(normalizedCode, '', ''));
  const stateRef = useRef<PlayerState>(state);
  stateRef.current = state;
  const clockRef = useRef<RealClock>(new RealClock(0));
  const backendRef = useRef<Backend | null>(null);
  const transportRef = useRef<PlayerTransport | null>(null);
  const joinedRef = useRef(false);
  const wasDownRef = useRef(false);
  const joinedStorageRef = useRef(false);
  const autoJoinPendingRef = useRef(false);
  const joiningRef = useRef(false);
  const mountedRef = useRef(true);
  const [, setFrame] = useState(0);

  const update = useCallback((action: PlayerAction): void => {
    const next = playerReducer(stateRef.current, action);
    stateRef.current = next;
    dispatch({ type: 'replace', state: next });
  }, []);

  const ensureNetwork = useCallback((): { backend: Backend; transport: PlayerTransport } => {
    if (backendRef.current !== null && transportRef.current !== null) {
      return { backend: backendRef.current, transport: transportRef.current };
    }
    const client = getSupabase();
    const backend = createBackend(client);
    const transport = createPlayerTransport(client);
    backendRef.current = backend;
    transportRef.current = transport;
    transport.onStatus((status) => {
      update({ type: 'conn', status });
      if (status === 'down') {
        wasDownRef.current = true;
      } else if (wasDownRef.current && joinedRef.current) {
        wasDownRef.current = false;
        void backend.submitAction(stateRef.current.pid, { kind: 'hello' }).catch(() => {
          update({ type: 'conn', status: 'down' });
        });
      }
    });
    return { backend, transport };
  }, [update]);

  const sendHello = useCallback((): void => {
    const pid = stateRef.current.pid;
    if (pid === '') return;
    try {
      const { backend } = ensureNetwork();
      void backend.submitAction(pid, { kind: 'hello' }).catch(() => {
        update({ type: 'conn', status: 'down' });
      });
    } catch {
      update({ type: 'conn', status: 'down' });
    }
  }, [ensureNetwork, update]);

  useEffect(() => {
    const saved = savedIdentity(normalizedCode);
    joinedStorageRef.current = saved.joined;
    autoJoinPendingRef.current = saved.joined;
    const next = initialPlayer(normalizedCode, saved.pid, saved.nick);
    stateRef.current = next;
    dispatch({ type: 'replace', state: next });
  }, [normalizedCode]);

  useEffect(() => {
    try {
      if (state.pid === '' || state.code !== normalizedCode) return;
      window.localStorage.setItem(storageKey(normalizedCode), JSON.stringify({ pid: state.pid, nick: state.nick, joined: joinedStorageRef.current }));
    } catch {
      // The player can still join when local storage is unavailable.
    }
  }, [normalizedCode, state.code, state.pid, state.nick]);

  useEffect(() => {
    const timer = window.setInterval(() => setFrame((frame) => frame + 1), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    if (state.g === undefined || state.pid === '') return;
    try {
      const { transport } = ensureNetwork();
      void transport.joinGroup(normalizedCode, state.g, (event, payload) => {
        update({ type: 'event', event, payload, now: clockRef.current.now() });
      }).then(() => {
        if (!active) return;
        const current = stateRef.current;
        if (current.phase === 'round' && current.orderR !== current.r) sendHello();
      }).catch(() => {
        update({ type: 'conn', status: 'down' });
      });
    } catch {
      update({ type: 'conn', status: 'down' });
    }
    return () => { active = false; };
  }, [normalizedCode, state.g, state.pid, ensureNetwork, sendHello, update]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      joinedRef.current = false;
      const transport = transportRef.current;
      transportRef.current = null;
      backendRef.current = null;
      transport?.close();
    };
  }, []);

  const join = useCallback(async (nick: string): Promise<void> => {
    if (joiningRef.current) return;
    joiningRef.current = true;
    const cleanNick = nick.trim().slice(0, 12);
    const current = stateRef.current;
    const next = { ...current, nick: cleanNick, joinError: undefined };
    stateRef.current = next;
    dispatch({ type: 'replace', state: next });
    try {
      joinedStorageRef.current = true;
      window.localStorage.setItem(storageKey(normalizedCode), JSON.stringify({ pid: current.pid, nick: cleanNick, joined: true }));
    } catch {
      // Continue with the in-memory identity.
    }
    try {
      const { backend, transport } = ensureNetwork();
      const clock = await RealClock.measure(backend);
      if (!mountedRef.current) return;
      clockRef.current = clock;
      const slot = await backend.joinRoom(normalizedCode, current.pid, cleanNick);
      if (!mountedRef.current) return;
      update({ type: 'joined', slot });
      joinedRef.current = true;
      const handler = (event: string, payload: unknown): void => {
        update({ type: 'event', event, payload, now: clockRef.current.now() });
        if (event === 'round_start') {
          const latest = stateRef.current;
          if (latest.phase === 'round' && (latest.role === undefined || latest.orderR !== latest.r)) sendHello();
        }
      };
      await Promise.all([
        transport.joinRoom(normalizedCode, handler),
        transport.joinPrivate(current.pid, handler),
      ]);
      if (!mountedRef.current) return;
      void backend.submitAction(current.pid, { kind: 'hello' }).catch(() => {
        update({ type: 'conn', status: 'down' });
      });
    } catch (error) {
      if (!mountedRef.current) return;
      update({ type: 'joinError', code: errorCode(error) });
      if (errorCode(error) !== 'network') {
        joinedStorageRef.current = false;
        try {
          window.localStorage.setItem(storageKey(normalizedCode), JSON.stringify({ pid: current.pid, nick: cleanNick, joined: false }));
        } catch {
          // Keep the in-memory identity if storage is unavailable.
        }
      }
    } finally {
      joiningRef.current = false;
    }
  }, [ensureNetwork, normalizedCode, sendHello, update]);

  useEffect(() => {
    if (!autoJoinPendingRef.current || state.pid === '' || state.nick.trim() === '') return;
    autoJoinPendingRef.current = false;
    void join(state.nick);
  }, [join, state.nick, state.pid]);

  const submit = useCallback((action: Action, markAnswered: boolean): void => {
    const current = stateRef.current;
    if (markAnswered) update({ type: 'answered' });
    try {
      const { backend } = ensureNetwork();
      void backend.submitAction(current.pid, action).catch(() => {
        update({ type: 'conn', status: 'down' });
      });
    } catch {
      update({ type: 'conn', status: 'down' });
    }
  }, [ensureNetwork, update]);

  const cut = useCallback((at: number): void => {
    const current = stateRef.current;
    if (current.phase !== 'round' || current.role !== 'S' || current.answered || stepAt(current, clockRef.current.now()) !== 'galaw') return;
    submit({ kind: 'cut', r: current.r, at }, true);
  }, [submit]);
  const bluff = useCallback((): void => {
    const current = stateRef.current;
    if (current.phase !== 'round' || current.role !== 'S' || current.answered || stepAt(current, clockRef.current.now()) !== 'galaw') return;
    submit({ kind: 'bluff', r: current.r }, true);
  }, [submit]);
  const accuse = useCallback((pick: Slot | -1): void => {
    const current = stateRef.current;
    if (current.phase !== 'round' || current.role !== 'I' || current.answered || stepAt(current, clockRef.current.now()) !== 'accuse') return;
    submit({ kind: 'accuse', r: current.r, pick }, true);
  }, [submit]);
  const answer = useCallback((i: number): void => {
    const current = stateRef.current;
    if (current.phase !== 'puzzle' || current.answered || stepAt(current, clockRef.current.now()) !== 'answer') return;
    submit({ kind: 'answer', p: current.p, pick: i }, true);
  }, [submit]);

  const sendChat = useCallback((text: string): boolean => {
    const current = stateRef.current;
    const g = current.g;
    const slot = current.slot;
    if (g === undefined || slot === undefined) return false;
    const currentNow = clockRef.current.now();
    const win = chatWindow(current, currentNow);
    const result = canSend({
      live: win.open,
      hostOn: current.chatOn,
      text,
      now: currentNow,
      lastSelf: current.lastChatSelf,
      lastGroup: current.lastChatGroup,
      openAt: win.openAt,
      closesAt: win.closesAt,
      g,
    });
    if (!result.ok) return false;
    update({ type: 'chatSent', slot, text: result.text, now: currentNow });
    try {
      const { transport } = ensureNetwork();
      void transport.sendChat(normalizedCode, g, { slot, text: result.text }).catch(() => {
        update({ type: 'conn', status: 'down' });
      });
    } catch {
      update({ type: 'conn', status: 'down' });
    }
    return true;
  }, [ensureNetwork, normalizedCode, update]);

  const sync = useCallback((): void => sendHello(), [sendHello]);
  const now = useCallback((): number => clockRef.current.now(), []);
  const screen = screenFor(state, now());
  return { state, screen, join: (nick) => join(nick), cut, bluff, accuse, answer, sendChat, sync, now };
}
