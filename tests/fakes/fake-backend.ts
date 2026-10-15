import type { Action, HostState, Slot } from '../../lib/types';
import type { Backend, Clock, PullResult } from '../../lib/contracts';
import { BackendError } from '../../lib/contracts';

export interface FakeBackendOptions {
  commitDelayMs?: (id: number) => number;
}

interface StoredAction {
  id: number;
  code: string;
  pid: string;
  kind: Action['kind'];
  payload: Action;
  created_at: number;
  visibleAt: number;
}

interface RoomRec {
  code: string;
  hostKey: string;
  open: boolean;
  nextSlot: number;
  snapshot: HostState | null;
  byPid: Map<string, { slot: Slot; nick: string }>;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const VALID_KINDS: ReadonlySet<string> = new Set(['hello', 'chat', 'cut', 'bluff', 'accuse', 'answer']);

function cloneAction(action: Action): Action {
  return JSON.parse(JSON.stringify(action)) as Action;
}

function cloneState(st: HostState): HostState {
  return JSON.parse(JSON.stringify(st)) as HostState;
}

export class FakeBackend implements Backend {
  private rooms = new Map<string, RoomRec>();
  private pidToCode = new Map<string, string>();
  private actions: StoredAction[] = [];
  private nextId = 1;
  private roomSeq = 0;

  constructor(
    private clock: Clock,
    private opts?: FakeBackendOptions,
  ) {}

  async serverNow(): Promise<number> {
    return this.clock.now();
  }

  async createRoom(): Promise<{ code: string; hostKey: string }> {
    let code = '';
    for (;;) {
      code = '';
      for (let i = 0; i < 4; i++) {
        const idx = Math.floor(Math.random() * CODE_CHARS.length);
        code += CODE_CHARS[idx];
      }
      if (!this.rooms.has(code)) break;
    }
    const hostKey = `fake-host-${this.roomSeq++}-${Math.floor(Math.random() * 1000000000)}`;
    this.rooms.set(code, {
      code,
      hostKey,
      open: true,
      nextSlot: 0,
      snapshot: null,
      byPid: new Map<string, { slot: Slot; nick: string }>(),
    });
    return { code, hostKey };
  }

  async joinRoom(code: string, pid: string, nick: string): Promise<Slot> {
    const upper = code.toUpperCase();
    const room = this.rooms.get(upper);
    if (room === undefined) throw new BackendError('no_room');
    const existing = room.byPid.get(pid);
    if (existing !== undefined) return existing.slot;
    const globalCode = this.pidToCode.get(pid);
    if (globalCode !== undefined && globalCode !== upper) throw new BackendError('network');
    if (!room.open) throw new BackendError('closed');
    if (room.nextSlot >= 60) throw new BackendError('full');
    const n = nick.trim().slice(0, 16);
    if (n.length < 1) throw new BackendError('bad_nick');
    const lower = n.toLowerCase();
    for (const v of room.byPid.values()) {
      if (v.nick.toLowerCase() === lower) throw new BackendError('dup_nick');
    }
    const slot = room.nextSlot;
    room.byPid.set(pid, { slot, nick: n });
    room.nextSlot += 1;
    this.pidToCode.set(pid, upper);
    return slot;
  }

  async submitAction(pid: string, action: Action): Promise<void> {
    let room: RoomRec | undefined;
    for (const r of this.rooms.values()) {
      if (r.byPid.has(pid)) {
        room = r;
        break;
      }
    }
    if (room === undefined) throw new BackendError('no_player');
    if (!VALID_KINDS.has(action.kind)) throw new BackendError('bad_kind');
    const size = JSON.stringify(action ?? {}).length;
    if (size > 400) throw new BackendError('too_big');
    const id = this.nextId++;
    const created = this.clock.now();
    const delay = this.opts?.commitDelayMs?.(id) ?? 0;
    this.actions.push({
      id,
      code: room.code,
      pid,
      kind: action.kind,
      payload: cloneAction(action),
      created_at: created,
      visibleAt: created + delay,
    });
  }

  private checkedRoom(code: string, hostKey: string): RoomRec {
    const upper = code.toUpperCase();
    const room = this.rooms.get(upper);
    if (room === undefined || room.hostKey !== hostKey) throw new BackendError('bad_key');
    return room;
  }

  async closeLobby(code: string, hostKey: string): Promise<void> {
    const room = this.checkedRoom(code, hostKey);
    room.open = false;
  }

  async hostPull(code: string, hostKey: string, afterId: number): Promise<PullResult> {
    const room = this.checkedRoom(code, hostKey);
    const now = this.clock.now();
    const players = Array.from(room.byPid.entries())
      .map(([pid, v]) => ({ pid, slot: v.slot, nick: v.nick }))
      .sort((a, b) => a.slot - b.slot);
    const actions = this.actions
      .filter((a) => a.code === room.code && a.id > afterId && a.visibleAt <= now)
      .sort((a, b) => a.id - b.id)
      .map((a) => ({ id: a.id, pid: a.pid, kind: a.kind, payload: cloneAction(a.payload), created_at: a.created_at }));
    return { now, players, actions };
  }

  async hostSave(code: string, hostKey: string, snap: HostState): Promise<void> {
    const room = this.checkedRoom(code, hostKey);
    room.snapshot = cloneState(snap);
  }

  async hostLoad(code: string, hostKey: string): Promise<HostState | null> {
    const room = this.checkedRoom(code, hostKey);
    if (room.snapshot === null) return null;
    return cloneState(room.snapshot);
  }
}
