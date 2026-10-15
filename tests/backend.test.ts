import test from 'node:test';
import assert from 'node:assert/strict';
import { speedFor } from '../lib/clock';
import { createBackend } from '../lib/backend';
import { BackendError } from '../lib/contracts';
import type { SupabaseClient } from '@supabase/supabase-js';

interface RpcCall {
  fn: string;
  args: Record<string, unknown>;
}

function fakeClient(handler: (fn: string, args: Record<string, unknown>) => { data: unknown; error: { message: string } | null }): { client: SupabaseClient; calls: RpcCall[] } {
  const calls: RpcCall[] = [];
  const client = {
    rpc: (fn: string, args?: Record<string, unknown>) => {
      const a = args ?? {};
      calls.push({ fn, args: a });
      const r = handler(fn, a);
      return Promise.resolve(r);
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

test('serverNow calls server_now and returns a number', async () => {
  const { client, calls } = fakeClient(() => ({ data: 1700000000000, error: null }));
  const backend = createBackend(client);
  const now = await backend.serverNow();
  assert.equal(now, 1700000000000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.fn, 'server_now');
});

test('createRoom maps code/host_key and uses RPC name create_room', async () => {
  const { client, calls } = fakeClient((fn) => {
    assert.equal(fn, 'create_room');
    return { data: { code: 'ABCD', host_key: 'key-1' }, error: null };
  });
  const backend = createBackend(client);
  const room = await backend.createRoom();
  assert.deepEqual(room, { code: 'ABCD', hostKey: 'key-1' });
  assert.equal(calls[0]!.fn, 'create_room');
});

test('joinRoom uppercases the code and uses p_code/p_pid/p_nick', async () => {
  const { client, calls } = fakeClient(() => ({ data: 7, error: null }));
  const backend = createBackend(client);
  const slot = await backend.joinRoom('abcd', 'pid-1', 'Tala');
  assert.equal(slot, 7);
  assert.equal(calls[0]!.fn, 'join_room');
  assert.deepEqual(calls[0]!.args, { p_code: 'ABCD', p_pid: 'pid-1', p_nick: 'Tala' });
});

test('submitAction uses p_pid/p_kind/p_payload', async () => {
  const { client, calls } = fakeClient(() => ({ data: null, error: null }));
  const backend = createBackend(client);
  await backend.submitAction('pid-1', { kind: 'accuse', r: 0, pick: 2 });
  assert.equal(calls[0]!.fn, 'submit_action');
  assert.equal(calls[0]!.args['p_pid'], 'pid-1');
  assert.equal(calls[0]!.args['p_kind'], 'accuse');
  const payload = calls[0]!.args['p_payload'] as Record<string, unknown>;
  assert.equal(payload['r'], 0);
  assert.equal(payload['pick'], 2);
});

test('closeLobby uses p_code/p_key', async () => {
  const { client, calls } = fakeClient(() => ({ data: null, error: null }));
  const backend = createBackend(client);
  await backend.closeLobby('abcd', 'key-1');
  assert.equal(calls[0]!.fn, 'close_lobby');
  assert.deepEqual(calls[0]!.args, { p_code: 'ABCD', p_key: 'key-1' });
});

test('hostPull converts now/players/actions t to created_at', async () => {
  const { client, calls } = fakeClient(() => ({
    data: {
      now: 1700000001000,
      players: [{ pid: 'p1', slot: 0, nick: 'A' }],
      actions: [{ id: 3, pid: 'p1', kind: 'hello', payload: {}, t: 1700000000500 }],
    },
    error: null,
  }));
  const backend = createBackend(client);
  const res = await backend.hostPull('ABCD', 'key-1', 0);
  assert.equal(calls[0]!.fn, 'host_pull');
  assert.deepEqual(calls[0]!.args, { p_code: 'ABCD', p_key: 'key-1', p_after: 0 });
  assert.equal(res.now, 1700000001000);
  assert.deepEqual(res.players, [{ pid: 'p1', slot: 0, nick: 'A' }]);
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0]!.id, 3);
  assert.equal(res.actions[0]!.created_at, 1700000000500);
  assert.equal(res.actions[0]!.kind, 'hello');
});

test('hostSave uses p_code/p_key/p_snap and hostLoad returns snapshot or null', async () => {
  const { client: c1, calls: calls1 } = fakeClient(() => ({ data: null, error: null }));
  const b1 = createBackend(c1);
  const snap = { code: 'ABCD' } as unknown as import('../lib/types').HostState;
  await b1.hostSave('ABCD', 'key-1', snap);
  assert.equal(calls1[0]!.fn, 'host_save');
  assert.equal(calls1[0]!.args['p_code'], 'ABCD');
  assert.equal(calls1[0]!.args['p_key'], 'key-1');

  const { client: c2 } = fakeClient(() => ({ data: null, error: null }));
  const b2 = createBackend(c2);
  const loadedNull = await b2.hostLoad('ABCD', 'key-1');
  assert.equal(loadedNull, null);

  const { client: c3, calls: calls3 } = fakeClient(() => ({ data: snap, error: null }));
  const b3 = createBackend(c3);
  const loaded = await b3.hostLoad('ABCD', 'key-1');
  assert.deepEqual(loaded, snap);
  assert.equal(calls3[0]!.fn, 'host_load');
});

test('RPC error messages map to BackendError codes', async () => {
  const codes = ['no_room', 'closed', 'full', 'bad_nick', 'dup_nick', 'no_player', 'bad_kind', 'too_big', 'bad_key'] as const;
  for (const code of codes) {
    const { client } = fakeClient(() => ({ data: null, error: { message: `ERROR: ${code}` } }));
    const backend = createBackend(client);
    await assert.rejects(() => backend.joinRoom('ABCD', 'pid-1', 'x'), (err: unknown) => err instanceof BackendError && err.code === code);
  }
});

test('unknown RPC errors become network', async () => {
  const { client } = fakeClient(() => ({ data: null, error: { message: 'connection reset' } }));
  const backend = createBackend(client);
  await assert.rejects(() => backend.serverNow(), (err: unknown) => err instanceof BackendError && err.code === 'network');
});

test('speedFor: host+fast=1 => 0.4, else 1', () => {
  assert.equal(speedFor('/host', '?fast=1'), 0.4);
  assert.equal(speedFor('/ABCD', '?fast=1'), 1);
  assert.equal(speedFor('/host', ''), 1);
});

test('R5-4 submitAction maps no_player/bad_kind/too_big', async () => {
  for (const code of ['no_player', 'bad_kind', 'too_big'] as const) {
    const { client } = fakeClient(() => ({ data: null, error: { message: `ERROR: ${code}` } }));
    const backend = createBackend(client);
    await assert.rejects(() => backend.submitAction('pid-1', { kind: 'hello' }), (err: unknown) => err instanceof BackendError && err.code === code);
  }
});

test('R5-4 closeLobby maps bad_key (and unknown to network)', async () => {
  const { client: c1 } = fakeClient(() => ({ data: null, error: { message: 'ERROR: bad_key' } }));
  await assert.rejects(() => createBackend(c1).closeLobby('ABCD', 'wrong'), (err: unknown) => err instanceof BackendError && err.code === 'bad_key');
  const { client: c2 } = fakeClient(() => ({ data: null, error: { message: 'boom' } }));
  await assert.rejects(() => createBackend(c2).closeLobby('ABCD', 'k'), (err: unknown) => err instanceof BackendError && err.code === 'network');
});

test('R5-4 hostPull maps bad_key (and unknown to network)', async () => {
  const { client: c1 } = fakeClient(() => ({ data: null, error: { message: 'ERROR: bad_key' } }));
  await assert.rejects(() => createBackend(c1).hostPull('ABCD', 'wrong', 0), (err: unknown) => err instanceof BackendError && err.code === 'bad_key');
  const { client: c2 } = fakeClient(() => ({ data: null, error: { message: 'boom' } }));
  await assert.rejects(() => createBackend(c2).hostPull('ABCD', 'k', 0), (err: unknown) => err instanceof BackendError && err.code === 'network');
});

test('R5-4 hostSave maps bad_key (and unknown to network)', async () => {
  const snap = { code: 'ABCD' } as unknown as import('../lib/types').HostState;
  const { client: c1 } = fakeClient(() => ({ data: null, error: { message: 'ERROR: bad_key' } }));
  await assert.rejects(() => createBackend(c1).hostSave('ABCD', 'wrong', snap), (err: unknown) => err instanceof BackendError && err.code === 'bad_key');
  const { client: c2 } = fakeClient(() => ({ data: null, error: { message: 'boom' } }));
  await assert.rejects(() => createBackend(c2).hostSave('ABCD', 'k', snap), (err: unknown) => err instanceof BackendError && err.code === 'network');
});

test('R5-4 hostLoad maps bad_key (and unknown to network)', async () => {
  const { client: c1 } = fakeClient(() => ({ data: null, error: { message: 'ERROR: bad_key' } }));
  await assert.rejects(() => createBackend(c1).hostLoad('ABCD', 'wrong'), (err: unknown) => err instanceof BackendError && err.code === 'bad_key');
  const { client: c2 } = fakeClient(() => ({ data: null, error: { message: 'boom' } }));
  await assert.rejects(() => createBackend(c2).hostLoad('ABCD', 'k'), (err: unknown) => err instanceof BackendError && err.code === 'network');
});

test('R5-4 serverNow propagates coded errors (and rejects to network)', async () => {
  const { client: c1 } = fakeClient(() => ({ data: null, error: { message: 'ERROR: bad_key' } }));
  await assert.rejects(() => createBackend(c1).serverNow(), (err: unknown) => err instanceof BackendError && err.code === 'bad_key');
  const throwing = {
    rpc: () => Promise.reject(new Error('down')),
  } as unknown as SupabaseClient;
  await assert.rejects(() => createBackend(throwing).serverNow(), (err: unknown) => err instanceof BackendError && err.code === 'network');
});

test('R5-4 createRoom propagates errors to BackendError', async () => {
  const { client: c1 } = fakeClient(() => ({ data: null, error: { message: 'ERROR: too_big' } }));
  await assert.rejects(() => createBackend(c1).createRoom(), (err: unknown) => err instanceof BackendError && err.code === 'too_big');
  const { client: c2 } = fakeClient(() => ({ data: null, error: { message: 'boom' } }));
  await assert.rejects(() => createBackend(c2).createRoom(), (err: unknown) => err instanceof BackendError && err.code === 'network');
});

test('R5-4 joinRoom maps closed/full explicitly', async () => {
  for (const code of ['closed', 'full'] as const) {
    const { client } = fakeClient(() => ({ data: null, error: { message: `ERROR: ${code}` } }));
    await assert.rejects(() => createBackend(client).joinRoom('ABCD', 'pid-1', 'x'), (err: unknown) => err instanceof BackendError && err.code === code);
  }
});
