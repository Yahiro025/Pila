'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Backend, Clock, Engine, HostView } from './contracts';
import { createBackend } from './backend';
import { RealClock, speedFor } from './clock';
import { createEngine, initialState } from './engine';
import { startHostLoops } from './host-loop';
import { createHostTransport } from './realtime';
import { defaultRng } from './rng';
import { SendQueue } from './send';
import { getSupabase } from './supabase';
import { NEW_STRINGS } from './copy';
import type { HostState } from './types';

const STORAGE_KEY = 'pila:host';

export interface StoredHostRoom {
  code: string;
  hostKey: string;
}

export interface ResolvedHostRoom extends StoredHostRoom {
  snapshot: HostState | null;
  players: Awaited<ReturnType<Backend['hostPull']>>['players'];
  actions: Awaited<ReturnType<Backend['hostPull']>>['actions'];
  created: boolean;
}

export async function resolveHostRoom(
  backend: Backend,
  stored: StoredHostRoom | null,
  speed: number,
  onCreated?: (room: StoredHostRoom) => void,
): Promise<ResolvedHostRoom> {
  if (stored !== null) {
    const snapshot = await backend.hostLoad(stored.code, stored.hostKey);
    const after = snapshot === null ? 0 : Math.max(0, snapshot.lastActionId - 300);
    const pulled = await backend.hostPull(stored.code, stored.hostKey, after);
    return { ...stored, snapshot, players: pulled.players, actions: pulled.actions, created: false };
  }

  const room = await backend.createRoom();
  onCreated?.(room);
  const snapshot = initialState(room.code, room.hostKey, speed);
  await backend.hostSave(room.code, room.hostKey, snapshot);
  return { ...room, snapshot, players: [], actions: [], created: true };
}

interface Runtime {
  engine: Engine;
  stop: () => void;
  close: () => void;
  beforeStart(): Promise<void>;
}

function readStoredRoom(): StoredHostRoom | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (typeof record['code'] !== 'string' || typeof record['hostKey'] !== 'string') return null;
    return { code: record['code'], hostKey: record['hostKey'] };
  } catch {
    return null;
  }
}

function errorText(_error: unknown): string {
  return NEW_STRINGS['hostNetworkError'];
}

export function useHost(): {
  view: HostView | null;
  error: string | null;
  start(): Promise<void>;
  pause(): void;
  resume(): void;
  skip(): void;
  toggleChat(): void;
  resetRoom(): Promise<void>;
} {
  const [view, setView] = useState<HostView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const runtimeRef = useRef<Runtime | null>(null);
  const bootRef = useRef<Promise<{ backend: Backend; speed: number; clock: Clock; room: ResolvedHostRoom }> | null>(null);
  const activeRef = useRef(false);
  const startingRef = useRef(false);

  const mountRuntime = useCallback((
    backend: Backend,
    clock: Clock,
    room: ResolvedHostRoom,
    isActive: () => boolean,
  ): Runtime => {
    const transport = createHostTransport(getSupabase(), room.code);
    const send = new SendQueue(transport, clock);
    const engine = createEngine({ backend, send, clock, rng: defaultRng, code: room.code, hostKey: room.hostKey, speed: clock.scale(1) }, room.snapshot ?? undefined);
    if (room.snapshot === null || room.actions.length > 0 || room.players.length > 0) {
      engine.onActions(room.actions, room.players);
    }
    engineRef.current = engine;
    const syncView = (): void => {
      if (isActive()) setView(engine.getView());
    };
    syncView();
    const unsubscribe = engine.subscribe(syncView);
    let lastLobbyPlayers = (room.snapshot?.players ?? []).map((p) => `${p.slot}:${p.nick}`).join('|');
    let saveVersion = 0;
    let lobbySavePending: Promise<void> = Promise.resolve();
    const checkLobbySave = (): void => {
      const state = engine.getState();
      if (state.phase !== 'lobby') return;
      const signature = state.players.map((p) => `${p.slot}:${p.nick}`).join('|');
      if (signature === lastLobbyPlayers) return;
      lastLobbyPlayers = signature;
      const version = ++saveVersion;
      lobbySavePending = clock.sleep(1000).then(async () => {
        if (!isActive() || version !== saveVersion || engine.getState().phase !== 'lobby') return;
        await backend.hostSave(room.code, room.hostKey, engine.getState());
      }).catch((e: unknown) => { if (isActive()) setError(errorText(e)); });
    };
    const unsubscribeLobby = engine.subscribe(checkLobbySave);
    checkLobbySave();
    const stop = startHostLoops({
      engine,
      backend,
      code: room.code,
      hostKey: room.hostKey,
      clock,
      onError: (e) => { if (isActive()) setError(errorText(e)); },
      onPulse: syncView,
    });
    return {
      engine,
      stop: () => { stop(); unsubscribe(); unsubscribeLobby(); },
      close: () => transport.close(),
      beforeStart: async () => { await lobbySavePending; },
    };
  }, []);

  useEffect(() => {
    let active = true;
    let runtime: Runtime | null = null;
    activeRef.current = true;
    if (bootRef.current === null) {
      bootRef.current = (async () => {
        const client = getSupabase();
        const backend = createBackend(client);
        const speed = speedFor(window.location.pathname, window.location.search);
        const clock = await RealClock.measure(backend, speed);
        const room = await resolveHostRoom(backend, readStoredRoom(), speed, (created) => {
          try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(created)); }
          catch (e) { setError(errorText(e)); }
        });
        return { backend, speed, clock, room };
      })();
    }
    void bootRef.current.then(({ backend, clock, room }) => {
      if (!active) return;
      runtime = mountRuntime(backend, clock, room, () => activeRef.current);
      runtimeRef.current = runtime;
    }).catch((e: unknown) => { if (active) setError(errorText(e)); });
    return () => {
      active = false;
      activeRef.current = false;
      const current = runtimeRef.current ?? runtime;
      current?.stop();
      current?.close();
      runtimeRef.current = null;
      engineRef.current = null;
    };
  }, [mountRuntime]);

  const start = useCallback(async (): Promise<void> => {
    if (startingRef.current) return;
    startingRef.current = true;
    try { await runtimeRef.current?.beforeStart(); await engineRef.current?.startGame(); setError(null); }
    catch (e) { setError(errorText(e)); }
    finally { startingRef.current = false; }
  }, []);
  const pause = useCallback((): void => { engineRef.current?.pause(); }, []);
  const resume = useCallback((): void => { engineRef.current?.resume(); }, []);
  const skip = useCallback((): void => { engineRef.current?.skip(); }, []);
  const toggleChat = useCallback((): void => {
    const engine = engineRef.current;
    if (engine !== null) engine.setChat(!engine.getView().chatOn);
  }, []);
  const resetRoom = useCallback(async (): Promise<void> => {
    if (!window.confirm(NEW_STRINGS['hostResetConfirm'])) return;
    const boot = bootRef.current;
    const runtime = runtimeRef.current;
    if (boot === null) return;
    try {
      const { backend, speed } = await boot;
      runtime?.stop();
      runtime?.close();
      const room = await resolveHostRoom(backend, null, speed, (created) => {
        try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(created)); }
        catch (e) { setError(errorText(e)); }
      });
      const clock = await RealClock.measure(backend, speed);
      const next = mountRuntime(backend, clock, room, () => activeRef.current);
      runtimeRef.current = next;
      engineRef.current = next.engine;
      setError(null);
    } catch (e) { setError(errorText(e)); }
  }, [mountRuntime]);

  return { view, error, start, pause, resume, skip, toggleChat, resetRoom };
}
