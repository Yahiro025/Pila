import type { SupabaseClient } from '@supabase/supabase-js';
import type { Action, ActionRow, HostState, Slot } from './types';
import type { Backend, BackendErrorCode, PullResult } from './contracts';
import { BackendError } from './contracts';

type RpcResponse = {
  data: unknown;
  error: { message: string } | null;
};

type RpcClient = {
  rpc(fn: string, args?: Record<string, unknown>): Promise<RpcResponse>;
};

const ERROR_CODES: readonly BackendErrorCode[] = [
  'no_room',
  'closed',
  'full',
  'bad_nick',
  'dup_nick',
  'no_player',
  'bad_kind',
  'too_big',
  'bad_key',
];

function mapRpcError(message: string): BackendError {
  for (const code of ERROR_CODES) {
    if (message.includes(code)) return new BackendError(code, message);
  }
  return new BackendError('network', message);
}

function throwIfError(error: { message: string } | null): void {
  if (error) throw mapRpcError(error.message ?? '');
}

function toNumber(value: unknown, what: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new BackendError('network', `bad ${what}`);
  return n;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function actionPayload(action: Action): Record<string, unknown> {
  switch (action.kind) {
    case 'hello':
      return {};
    case 'chat':
      return { text: action.text };
    case 'cut':
      return { r: action.r, at: action.at };
    case 'bluff':
      return { r: action.r };
    case 'accuse':
      return { r: action.r, pick: action.pick };
    case 'answer':
      return { p: action.p, pick: action.pick };
  }
}

export function createBackend(client?: SupabaseClient): Backend {
  if (!client) {
    throw new BackendError('network', 'createBackend requires a SupabaseClient');
  }
  const rpcClient = client as unknown as RpcClient;

  async function call(fn: string, args?: Record<string, unknown>): Promise<unknown> {
    let res: RpcResponse;
    try {
      res = await rpcClient.rpc(fn, args);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'network';
      throw new BackendError('network', message);
    }
    throwIfError(res.error);
    return res.data;
  }

  return {
    async serverNow(): Promise<number> {
      const data = await call('server_now');
      return toNumber(data, 'server_now');
    },

    async createRoom(): Promise<{ code: string; hostKey: string }> {
      const data = await call('create_room');
      if (!isRecord(data) || typeof data['code'] !== 'string' || typeof data['host_key'] !== 'string') {
        throw new BackendError('network', 'bad create_room response');
      }
      return { code: data['code'], hostKey: data['host_key'] };
    },

    async joinRoom(code: string, pid: string, nick: string): Promise<Slot> {
      const data = await call('join_room', {
        p_code: code.toUpperCase(),
        p_pid: pid,
        p_nick: nick,
      });
      return toNumber(data, 'join_room');
    },

    async submitAction(pid: string, action: Action): Promise<void> {
      await call('submit_action', {
        p_pid: pid,
        p_kind: action.kind,
        p_payload: actionPayload(action),
      });
    },

    async closeLobby(code: string, hostKey: string): Promise<void> {
      await call('close_lobby', { p_code: code.toUpperCase(), p_key: hostKey });
    },

    async hostPull(code: string, hostKey: string, afterId: number): Promise<PullResult> {
      const data = await call('host_pull', {
        p_code: code.toUpperCase(),
        p_key: hostKey,
        p_after: afterId,
      });
      if (!isRecord(data)) throw new BackendError('network', 'bad host_pull response');
      const now = toNumber(data['now'], 'host_pull.now');
      const playersRaw: unknown = data['players'];
      const actionsRaw: unknown = data['actions'];
      const players: PullResult['players'] = [];
      if (Array.isArray(playersRaw)) {
        for (const p of playersRaw) {
          if (!isRecord(p) || typeof p['pid'] !== 'string' || typeof p['nick'] !== 'string') continue;
          players.push({ pid: p['pid'], slot: toNumber(p['slot'], 'slot'), nick: p['nick'] });
        }
      }
      const actions: ActionRow[] = [];
      if (Array.isArray(actionsRaw)) {
        for (const a of actionsRaw) {
          if (!isRecord(a)) continue;
          const kind = a['kind'];
          if (typeof kind !== 'string') continue;
          const payloadRaw: unknown = a['payload'];
          const base: Record<string, unknown> = isRecord(payloadRaw) ? { ...payloadRaw } : {};
          base['kind'] = kind;
          actions.push({
            id: toNumber(a['id'], 'action.id'),
            pid: typeof a['pid'] === 'string' ? a['pid'] : '',
            kind: kind as ActionRow['kind'],
            payload: base as unknown as Action,
            created_at: toNumber(a['t'], 'action.t'),
          });
        }
      }
      return { now, players, actions };
    },

    async hostSave(code: string, hostKey: string, snap: HostState): Promise<void> {
      await call('host_save', {
        p_code: code.toUpperCase(),
        p_key: hostKey,
        p_snap: snap as unknown as Record<string, unknown>,
      });
    },

    async hostLoad(code: string, hostKey: string): Promise<HostState | null> {
      const data = await call('host_load', {
        p_code: code.toUpperCase(),
        p_key: hostKey,
      });
      if (data === null || data === undefined) return null;
      return data as unknown as HostState;
    },
  };
}
