// Task 2.4 — secrecy and pacing audits over a simulated game log.
// Spec §§3, 4, 12 acceptance #4/#6; decisions D21, D32.
import { Recorder } from '../fakes/recorder';
import { PACE } from '../../lib/protocol';
import type { GameLog } from './harness';

function obj(p: unknown): Record<string, unknown> | null {
  return typeof p === 'object' && p !== null ? (p as Record<string, unknown>) : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// D32 audit rule: before the `result`/`puzzle_result` event, no room or group
// payload may carry the Sumingit slot or a puzzle answer. The `line` event is
// explicitly allowed (the cut is public inside its own group by design).
const SECRET_KEYS = ['s', 'sumingit', 'right', 'ans'];

export function auditSecrecy(log: GameLog): string[] {
  const v: string[] = [];
  const rec = new Recorder(log.net);
  const sends = log.net.events.filter((e) => e.kind === 'send' && e.event !== 'chat');

  // 1. Secret keys in room/group payloads (result/final events excepted).
  for (const e of sends) {
    if (e.channel.startsWith('p-')) continue;
    if (e.event === 'result' || e.event === 'puzzle_result' || e.event === 'final') continue;
    const p = obj(e.payload);
    if (p === null) continue;
    for (const k of SECRET_KEYS) {
      if (k in p) v.push(`secrecy: ${e.channel} ${e.event} at ${e.at} leaks key '${k}' before result`);
    }
    if (e.event === 'role' && (p['role'] as unknown) === 'S') {
      v.push(`secrecy: role 'S' on public channel ${e.channel} at ${e.at}`);
    }
  }

  // Requester group map from the room `start` event.
  const startPayload = rec.payloadsOf('start')[0];
  const grp: number[] = (() => {
    const p = startPayload === undefined ? null : obj(startPayload);
    const g = p === null ? null : p['grp'];
    return Array.isArray(g) ? (g as number[]) : [];
  })();
  const slotOfPid = new Map<string, number>();
  log.pids.forEach((pid, slot) => {
    slotOfPid.set(pid, slot);
  });
  // Sumingit slot per group per round, from the results the players saw.
  const roundS = new Map<number, number[]>();
  for (const r of log.results) {
    if (r.kind !== 'result') continue;
    const s = (r.payload as { r: number; s: number[] }).s;
    roundS.set((r.payload as { r: number }).r, s);
  }
  const checkRole = (where: string, r: number, slot: number | undefined, role: unknown): void => {
    if (slot === undefined || grp.length === 0 || (role !== 'I' && role !== 'S')) return;
    const g = grp[slot];
    const s = roundS.get(r);
    if (g === undefined || s === undefined) return;
    const expected = s[g] === slot ? 'S' : 'I';
    if (role !== expected) {
      v.push(`secrecy: ${where} for round ${r} gives role ${role} to slot ${slot}; expected ${expected}`);
    }
  };

  // 2. `role: 'S'` only on p-{pid}, only for the actual Sumingit's pid.
  // 3. Every `sync` carries only the requester's own role, and no `result`
  //    unless step === 'result'.
  for (const e of sends) {
    if (!e.channel.startsWith('p-')) continue;
    const p = obj(e.payload);
    if (p === null) continue;
    const slot = slotOfPid.get(e.channel.slice(2));
    if (e.event === 'role') {
      const r = num(p['r']);
      if (r !== null) checkRole(`role to ${e.channel}`, r, slot, p['role']);
    }
    if (e.event === 'sync') {
      for (const k of SECRET_KEYS) {
        if (k in p) v.push(`secrecy: sync to ${e.channel} at ${e.at} leaks key '${k}'`);
      }
      if ('result' in p && (p['step'] as unknown) !== 'result') {
        v.push(`secrecy: sync to ${e.channel} at ${e.at} carries result while step is '${String(p['step'])}'`);
      }
      if ((p['phase'] as unknown) === 'round') {
        const r = num(p['r']);
        if (r !== null) checkRole(`sync to ${e.channel}`, r, slot, p['role']);
      }
    }
  }

  // 4. Bluff and fair rounds leak nothing: a fair round (s all -1) sends no
  //    Sumingit role and no line event at all.
  for (const [r, s] of roundS) {
    if (!s.every((x) => x === -1)) continue;
    for (const e of sends) {
      const p = obj(e.payload);
      if (p === null) continue;
      if (e.event === 'role' && num(p['r']) === r && (p['role'] as unknown) === 'S') {
        v.push(`secrecy: fair round ${r} sent a Sumingit role at ${e.at}`);
      }
      if (e.event === 'line' && num(p['r']) === r) {
        v.push(`secrecy: fair round ${r} sent a line event at ${e.at}`);
      }
    }
  }
  return v;
}

export function auditPacing(log: GameLog): string[] {
  const v: string[] = [];
  const sends = log.net.events.filter((e) => e.kind === 'send' && e.event !== 'chat');

  // Privates >= 25 ms apart (spec §4 rule 2).
  const privs = sends
    .filter((e) => e.channel.startsWith('p-'))
    .map((e) => e.at)
    .sort((a, b) => a - b);
  for (let i = 1; i < privs.length; i++) {
    const gap = (privs[i] as number) - (privs[i - 1] as number);
    if (gap < PACE.PRIVATE_GAP_MS) {
      v.push(`pacing: privates ${gap} ms apart (< ${PACE.PRIVATE_GAP_MS} ms)`);
    }
  }
  // Group messages >= 25 ms apart (spec §4 rule 4).
  const groups = sends
    .filter((e) => e.channel.includes('grp-'))
    .map((e) => e.at)
    .sort((a, b) => a - b);
  for (let i = 1; i < groups.length; i++) {
    const gap = (groups[i] as number) - (groups[i - 1] as number);
    if (gap < PACE.GROUP_GAP_MS) {
      v.push(`pacing: group messages ${gap} ms apart (< ${PACE.GROUP_GAP_MS} ms)`);
    }
  }
  // Never two room messages < 1.2 s apart (spec §4 rule 3).
  const rooms = sends
    .filter((e) => e.channel.startsWith('room-'))
    .map((e) => e.at)
    .sort((a, b) => a - b);
  for (let i = 1; i < rooms.length; i++) {
    const gap = (rooms[i] as number) - (rooms[i - 1] as number);
    if (gap < PACE.ROOM_GAP_MS) {
      v.push(`pacing: room messages ${gap} ms apart (< ${PACE.ROOM_GAP_MS} ms)`);
    }
  }
  // Aggregate peak incl. chat (acceptance #4) and host-only bound (D21).
  const peak = log.net.peakPerSecond();
  if (peak >= 100) v.push(`pacing: peak ${peak} events/s >= 100`);
  const hostAt = log.net.events
    .filter((e) => e.event !== 'chat')
    .map((e) => e.at)
    .sort((a, b) => a - b);
  let hostMax = 0;
  for (let i = 0; i < hostAt.length; i++) {
    const t = hostAt[i] as number;
    let c = 0;
    for (let j = i; j < hostAt.length && (hostAt[j] as number) < t + 1000; j++) c += 1;
    if (c > hostMax) hostMax = c;
  }
  if (hostMax > 90) v.push(`pacing: host-only window holds ${hostMax} events (> 90)`);
  // Payloads under 6 KB (spec §4 rule 7).
  for (const e of sends) {
    const bytes = new TextEncoder().encode(JSON.stringify(e.payload ?? null)).byteLength;
    if (bytes >= 6 * 1024) {
      v.push(`pacing: ${e.channel} ${e.event} payload is ${bytes} bytes (>= 6 KB)`);
    }
  }
  return v;
}
