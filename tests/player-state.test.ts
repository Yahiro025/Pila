import test from 'node:test';
import assert from 'node:assert/strict';
import { initialPlayer, playerReducer, stepAt, screenFor, chatWindow, channelAllowsEvent, hasGroup } from '../lib/player-state';
import type { PlayerState } from '../lib/types';

const base = (): PlayerState => initialPlayer('ABCD', 'pid-1', 'Tala');

function ev(event: string, payload: unknown, now = 1_000_000): { type: 'event'; event: string; payload: unknown; now: number } {
  return { type: 'event', event, payload, now };
}

function deepFreeze<T>(o: T): T {
  if (o !== null && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}

// ---- initial ----

test('initialPlayer defaults', () => {
  const s = base();
  assert.equal(s.code, 'ABCD');
  assert.equal(s.pid, 'pid-1');
  assert.equal(s.nick, 'Tala');
  assert.equal(s.phase, 'join');
  assert.deepEqual(s.nicks, []);
  assert.deepEqual(s.order, []);
  assert.equal(s.orderR, -1);
  assert.equal(s.answered, false);
  assert.equal(s.chatOn, true);
  assert.equal(s.connection, 'ok');
});

// ---- joined / joinError / conn / offset / answered ----

test('joined sets slot and moves to wait', () => {
  const s = playerReducer(base(), { type: 'joined', slot: 7 });
  assert.equal(s.slot, 7);
  assert.equal(s.phase, 'wait');
});

test('joinError closed and full', () => {
  const c = playerReducer(base(), { type: 'joinError', code: 'closed' });
  assert.equal(c.joinError, 'closed');
  assert.equal(screenFor(c, 0), 'closed');
  const f = playerReducer(base(), { type: 'joinError', code: 'full' });
  assert.equal(screenFor(f, 0), 'full');
});

test('conn and offset', () => {
  const d = playerReducer(base(), { type: 'conn', status: 'down' });
  assert.equal(d.connection, 'down');
  const o = playerReducer(d, { type: 'offset', ms: 123 });
  assert.equal(o.serverOffset, 123);
});

test('answered sets answered true', () => {
  const s = playerReducer({ ...base(), answered: false }, { type: 'answered' });
  assert.equal(s.answered, true);
});

// ---- you / start ----

test('you sets slot and g', () => {
  const s = playerReducer(base(), ev('you', { slot: 3, g: 1 }));
  assert.equal(s.slot, 3);
  assert.equal(s.g, 1);
});

test('[RF2] start without prior you yields g', () => {
  let s = playerReducer(base(), { type: 'joined', slot: 4 });
  s = playerReducer(s, ev('start', { nicks: ['a', 'b', 'c', 'd', 'e'], grp: [0, 0, 1, 1, 0] }));
  assert.deepEqual(s.nicks, ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(s.grp, [0, 0, 1, 1, 0]);
  assert.equal(s.g, 0);
});

test('start stores nicks and grp', () => {
  const s = playerReducer(base(), ev('start', { nicks: ['x', 'y'], grp: [0, 1] }));
  assert.deepEqual(s.nicks, ['x', 'y']);
});

// ---- role / round_start / order / line ----

test('role stores role', () => {
  const s = playerReducer(base(), ev('role', { r: 0, role: 'S' }));
  assert.equal(s.role, 'S');
});

test('round_start sets round fields and resets answered', () => {
  let s: PlayerState = { ...base(), slot: 0, answered: true, roundResult: { r: 0, s: [1], d: [0], top: [], rk: [1], mv: [0], tot: [0] } };
  s = playerReducer(s, ev('round_start', { r: 1, t0: 5000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.equal(s.phase, 'round');
  assert.equal(s.step, 'role');
  assert.equal(s.r, 1);
  assert.equal(s.t0, 5000);
  assert.equal(s.wr, 3500);
  assert.equal(s.wa, 4000);
  assert.equal(s.wm, 8000);
  assert.equal(s.wc, 15000);
  assert.equal(s.answered, false);
  assert.equal(s.roundResult, undefined);
});

test('[RF2] order before round_start for same r survives it', () => {
  let s = base();
  s = playerReducer(s, ev('order', { r: 1, order: [2, 0, 1] }));
  assert.deepEqual(s.order, [2, 0, 1]);
  s = playerReducer(s, ev('round_start', { r: 1, t0: 9000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.deepEqual(s.order, [2, 0, 1]);
  assert.equal(s.orderR, 1);
});

test('order for round 0 does not survive round_start for round 1', () => {
  let s = base();
  s = playerReducer(s, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  s = playerReducer(s, ev('order', { r: 0, order: [0, 1, 2] }));
  assert.deepEqual(s.order, [0, 1, 2]);
  s = playerReducer(s, ev('round_start', { r: 1, t0: 9000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.deepEqual(s.order, []);
  assert.equal(s.orderR, -1);
});

test('order older than current is ignored', () => {
  let s = base();
  s = playerReducer(s, ev('round_start', { r: 1, t0: 9000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  const after = playerReducer(s, ev('order', { r: 0, order: [0, 1] }));
  assert.deepEqual(after.order, []);
});

test('line stores order/at/r', () => {
  let s = base();
  s = playerReducer(s, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  s = playerReducer(s, ev('line', { r: 0, order: [1, 0, 2], at: 0 }));
  assert.deepEqual(s.line, { order: [1, 0, 2], at: 0, r: 0 });
});

// ---- accuse_open / result ----

test('accuse_open sets accuse and adds sys line', () => {
  let s = base();
  s = playerReducer(s, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  s = playerReducer(s, ev('accuse_open', { r: 0, t0: 20000, dur: 15000 }));
  assert.equal(s.step, 'accuse');
  assert.equal(s.t0, 20000);
  assert.equal(s.dur, 15000);
  assert.ok(s.chat.some((c) => c.slot === -1 && c.text === 'Bukas ang chat. 15 segundo.'));
});

test('result sets result fields and scores', () => {
  let s: PlayerState = { ...base(), slot: 0, g: 0 };
  s = playerReducer(s, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  s = playerReducer(s, ev('accuse_open', { r: 0, t0: 20000, dur: 15000 }));
  const payload = { r: 0, s: [2], d: [120, -50, 100, 0, 0], top: [], rk: [1, 4, 2, 3, 3], mv: [1, 0, 0, 0, 0], tot: [120, -50, 100, 0, 0] };
  s = playerReducer(s, ev('result', payload));
  assert.equal(s.step, 'result');
  assert.equal(s.myScore, 120);
  assert.equal(s.myRank, 1);
  assert.equal(s.move, 1);
  assert.deepEqual(s.tot, [120, -50, 100, 0, 0]);
});

test('stale result with different r is ignored', () => {
  let s = base();
  s = playerReducer(s, ev('round_start', { r: 1, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  const before = s;
  const payload = { r: 0, s: [1], d: [0, 0], top: [], rk: [1, 1], mv: [0, 0], tot: [0, 0] };
  const after = playerReducer(s, ev('result', payload));
  assert.equal(after.step, before.step);
  assert.equal(after.roundResult, undefined);
});

test('[RF2] missed accuse_open followed by result still shows result', () => {
  let s: PlayerState = { ...base(), slot: 1 };
  s = playerReducer(s, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  const payload = { r: 0, s: [2], d: [0, 120, 100], top: [], rk: [2, 1, 3], mv: [0, 0, 0], tot: [0, 120, 100] };
  s = playerReducer(s, ev('result', payload));
  assert.equal(screenFor(s, 999999), 'result');
});

// ---- puzzle events ----

test('puzzle_start sets puzzle fields and clears round line', () => {
  let s: PlayerState = { ...base(), line: { order: [0, 1], at: 0, r: 0 }, answered: true };
  s = playerReducer(s, ev('puzzle_start', { p: 1, t0: 50000, dur: 2500 + 1700 * 3 + 15000, wans: 15000 }));
  assert.equal(s.phase, 'puzzle');
  assert.equal(s.p, 1);
  assert.equal(s.t0, 50000);
  assert.equal(s.wans, 15000);
  assert.equal(s.answered, false);
  assert.equal(s.line, undefined);
});

test('game break keeps the round result while waiting for the host, then puzzle start clears the wait', () => {
  const result: PlayerState = { ...base(), phase: 'round', step: 'result', r: 2, myScore: 250 };
  const waiting = playerReducer(result, ev('game_break', { next: 'puzzle' }));
  assert.equal(waiting.awaitingNextGame, true);
  assert.equal(screenFor(waiting, 9_000_000), 'result');
  assert.equal(waiting.myScore, 250);
  const playing = playerReducer(waiting, ev('puzzle_start', { p: 0, t0: 50000, dur: 25000, wans: 15000 }));
  assert.equal(playing.awaitingNextGame, false);
  assert.equal(playing.phase, 'puzzle');
  assert.equal(channelAllowsEvent('room', 'game_break'), true);
  assert.equal(channelAllowsEvent('grp', 'game_break'), false);
});

test('puzzle stores payload', () => {
  let s = base();
  s = playerReducer(s, ev('puzzle_start', { p: 0, t0: 1000, dur: 2500 + 1700 + 15000, wans: 15000 }));
  const pz = { p: 0, names: [0, 1, 2], ops: [{ op: 'deq' }], ask: 'front', opts: [[1], [0], [2], [3]] };
  s = playerReducer(s, ev('puzzle', pz));
  assert.deepEqual(s.puzzle, pz);
});

test('puzzle_result sets scores', () => {
  let s: PlayerState = { ...base(), slot: 1 };
  s = playerReducer(s, ev('puzzle_start', { p: 0, t0: 1000, dur: 2500 + 1700 + 15000, wans: 15000 }));
  const pr = { p: 0, ans: [2], d: [0, 150, 0], top: [], rk: [2, 1, 3], mv: [0, 1, 0], tot: [0, 150, 0] };
  s = playerReducer(s, ev('puzzle_result', pr));
  assert.equal(s.step, 'result');
  assert.equal(s.myScore, 150);
  assert.equal(s.myRank, 1);
});

test('stale puzzle_result with different p is ignored', () => {
  let s = base();
  s = playerReducer(s, ev('puzzle_start', { p: 1, t0: 1000, dur: 20000, wans: 15000 }));
  const after = playerReducer(s, ev('puzzle_result', { p: 0, ans: [0], d: [0], top: [], rk: [1], mv: [0], tot: [0] }));
  assert.equal(after.puzzleResult, undefined);
  assert.notEqual(after.step, 'result');
});

// ---- chat_toggle / chat / chatSent / hostChat ----

test('chat_toggle sets chatOn and adds sys line', () => {
  const on = playerReducer(base(), ev('chat_toggle', { on: false }));
  assert.equal(on.chatOn, false);
  assert.ok(on.chat.some((c) => c.slot === -1 && c.text === 'Pinatay ng host ang chat.'));
  const on2 = playerReducer(on, ev('chat_toggle', { on: true }));
  assert.equal(on2.chatOn, true);
  assert.ok(on2.chat.some((c) => c.slot === -1 && c.text === 'Binuksan ng host ang chat.'));
});

test('hostChat sets chatOn', () => {
  const s = playerReducer(base(), { type: 'hostChat', on: false });
  assert.equal(s.chatOn, false);
});

test('chat appends and sets lastChatGroup', () => {
  const s = playerReducer(base(), ev('chat', { slot: 2, text: 'hello' }, 7777));
  assert.deepEqual(s.chat, [{ slot: 2, text: 'hello' }]);
  assert.equal(s.lastChatGroup, 7777);
});

test('chatSent appends and sets both chat times', () => {
  const s = playerReducer(base(), { type: 'chatSent', slot: 0, text: 'hi', now: 8888 });
  assert.deepEqual(s.chat, [{ slot: 0, text: 'hi' }]);
  assert.equal(s.lastChatSelf, 8888);
  assert.equal(s.lastChatGroup, 8888);
});

test('chat cap 60 keeps the newest', () => {
  let s = base();
  for (let i = 0; i < 65; i++) s = playerReducer(s, ev('chat', { slot: 0, text: 'm' + i }, 1000 + i));
  assert.equal(s.chat.length, 60);
  assert.equal(s.chat[59]!.text, 'm64');
  assert.equal(s.chat[0]!.text, 'm5');
});

// ---- final / sync ----

test('final sets podium and totals', () => {
  let s: PlayerState = { ...base(), slot: 0 };
  s = playerReducer(s, ev('final', { podium: [[0, 300], [1, 200], [2, 100]], rk: [1, 2, 3], tot: [300, 200, 100] }));
  assert.equal(s.phase, 'final');
  assert.deepEqual(s.podium, [[0, 300], [1, 200], [2, 100]]);
  assert.equal(s.myScore, 300);
});

test('[RF2] sync restores a mid-round state', () => {
  const sync = {
    phase: 'round', step: 'galaw', r: 1, p: 0, t0: 5000, dur: 0,
    slot: 2, g: 0, nicks: ['a', 'b', 'c'], grp: [0, 0, 0],
    role: 'I', wr: 3500, wa: 4000, wm: 8000, wc: 15000, wans: 15000,
    order: [0, 1, 2], line: { order: [1, 0, 2], at: 0 },
    tot: [10, 20, 30], rk: [3, 2, 1], mv: [0, 0, 0], chatOn: true, answered: true, serverNow: 6000,
  };
  const s = playerReducer(base(), ev('sync', sync));
  assert.equal(s.phase, 'round');
  assert.equal(s.step, 'galaw');
  assert.equal(s.r, 1);
  assert.equal(s.slot, 2);
  assert.equal(s.g, 0);
  assert.equal(s.role, 'I');
  assert.deepEqual(s.order, [0, 1, 2]);
  assert.equal(s.orderR, 1);
  assert.deepEqual(s.line, { order: [1, 0, 2], at: 0, r: 1 });
  assert.equal(s.wr, 3500);
  assert.equal(s.answered, true);
});

// ---- unknown / malformed ----

test('unknown events leave state unchanged', () => {
  const s = base();
  const after = playerReducer(s, ev('nope', { x: 1 }));
  assert.deepEqual(after, s);
});

test('malformed payloads do not throw nor change state', () => {
  const events: Array<[string, unknown]> = [
    ['you', null], ['you', {}], ['you', { slot: 'x', g: 1 }],
    ['role', null], ['role', { r: 0, role: 'X' }],
    ['start', null], ['start', { nicks: 'x', grp: [] }],
    ['round_start', null], ['round_start', { r: 0 }],
    ['order', null], ['order', { r: 0, order: 'x' }],
    ['line', null], ['line', { r: 0, order: [], at: 'x' }],
    ['accuse_open', null], ['result', null], ['result', { r: 'x' }],
    ['puzzle_start', null], ['puzzle', null], ['puzzle_result', null],
    ['chat_toggle', null], ['chat', null], ['chat', { slot: 1 }],
    ['final', null], ['sync', null], ['sync', {}],
  ];
  for (const [e, p] of events) {
    const s = base();
    const after = playerReducer(s, ev(e, p));
    assert.deepEqual(after, s, e);
  }
});

test('reducer is pure (frozen input)', () => {
  const s = deepFreeze({ ...base(), order: [0, 1], chat: [{ slot: 0, text: 'a' }] });
  const out = playerReducer(s, ev('chat', { slot: 1, text: 'b' }, 5));
  assert.equal(out.chat.length, 2);
  assert.equal(s.chat.length, 1);
});

test('answered resets on round_start and puzzle_start', () => {
  let s: PlayerState = { ...base(), answered: true };
  s = playerReducer(s, ev('round_start', { r: 0, t0: 1, wr: 1, wa: 1, wm: 1, wc: 1 }));
  assert.equal(s.answered, false);
  s = playerReducer({ ...s, answered: true }, ev('puzzle_start', { p: 0, t0: 1, dur: 10, wans: 5 }));
  assert.equal(s.answered, false);
});

// ---- stepAt ----

test('stepAt boundaries at speed 1 (wr 3500, wa 4000)', () => {
  let s: PlayerState = { ...base(), phase: 'round', step: 'role', r: 0, t0: 10000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 };
  assert.equal(stepAt(s, 10000), 'role');
  assert.equal(stepAt(s, 13499), 'role');
  assert.equal(stepAt(s, 13500), 'memorize');
  assert.equal(stepAt(s, 17499), 'memorize');
  assert.equal(stepAt(s, 17500), 'galaw');
  assert.equal(stepAt(s, 99999), 'galaw');
  s = { ...s, step: 'accuse' };
  assert.equal(stepAt(s, 99999), 'accuse');
  s = { ...s, step: 'result' };
  assert.equal(stepAt(s, 99999), 'result');
});

test('stepAt boundaries at speed 0.4 (wr 1400, wa 1600)', () => {
  const s: PlayerState = { ...base(), phase: 'round', step: 'role', r: 0, t0: 10000, wr: 1400, wa: 1600, wm: 3200, wc: 6000 };
  assert.equal(stepAt(s, 11399), 'role');
  assert.equal(stepAt(s, 11400), 'memorize');
  assert.equal(stepAt(s, 12999), 'memorize');
  assert.equal(stepAt(s, 13000), 'galaw');
});

test('puzzle watch to answer at t0+dur-wans', () => {
  const full = 2500 + 1700 * 3 + 15000;
  const s: PlayerState = { ...base(), phase: 'puzzle', step: 'watch', p: 1, t0: 1000, dur: full, wans: 15000 };
  assert.equal(stepAt(s, 1000 + full - 15000 - 1), 'watch');
  assert.equal(stepAt(s, 1000 + full - 15000), 'answer');
  const done: PlayerState = { ...s, step: 'result' };
  assert.equal(stepAt(done, 1000 + full - 15000), 'result');
});

test('puzzle watch to answer at speed 0.4', () => {
  const full = (2500 + 1700 * 3 + 15000) * 0.4;
  const s: PlayerState = { ...base(), phase: 'puzzle', step: 'watch', p: 0, t0: 1000, dur: full, wans: 6000 };
  assert.equal(stepAt(s, 1000 + full - 6000 - 1), 'watch');
  assert.equal(stepAt(s, 1000 + full - 6000), 'answer');
});

// ---- screenFor 13 screens ----

test('screenFor covers all 13 screens', () => {
  assert.equal(screenFor(base(), 0), 'join');
  assert.equal(screenFor(playerReducer(base(), { type: 'joinError', code: 'closed' }), 0), 'closed');
  assert.equal(screenFor(playerReducer(base(), { type: 'joinError', code: 'full' }), 0), 'full');
  assert.equal(screenFor(playerReducer(base(), { type: 'joined', slot: 0 }), 0), 'wait');
  const t0 = 10000;
  const rs: PlayerState = { ...base(), phase: 'round', step: 'role', r: 0, t0, wr: 3500, wa: 4000, wm: 8000, wc: 15000, dur: 15000 };
  assert.equal(screenFor(rs, t0 + 1), 'role');
  assert.equal(screenFor(rs, t0 + 3500 + 1), 'tandaan');
  assert.equal(screenFor(rs, t0 + 3500 + 4000 + 1), 'galaw');
  assert.equal(screenFor({ ...rs, step: 'accuse', dur: 15000 }, t0 + 1), 'accuse');
  const res: PlayerState = { ...rs, phase: 'round', step: 'result', roundResult: { r: 0, s: [1], d: [0], top: [], rk: [1], mv: [0], tot: [0] } };
  assert.equal(screenFor(res, t0 + 1), 'result');
  const pz: PlayerState = { ...base(), phase: 'puzzle', step: 'watch', p: 0, t0: 1000, dur: 2500 + 1700 + 15000, wans: 15000 };
  assert.equal(screenFor(pz, 1001), 'pwatch');
  assert.equal(screenFor(pz, 1000 + 2500 + 1700 + 1), 'panswer');
  assert.equal(screenFor({ ...pz, step: 'result' }, 1000 + 2500 + 1700 + 1), 'presult');
  assert.equal(screenFor({ ...base(), phase: 'final' }, 0), 'final');
});

// ---- chatWindow ----

test('chatWindow round at speed 1', () => {
  const s: PlayerState = { ...base(), phase: 'round', step: 'accuse', t0: 20000, dur: 15000 };
  const w = chatWindow(s, 20001);
  assert.deepEqual(w, { open: true, openAt: 20000, closesAt: 35000 });
  const closed: PlayerState = { ...s, step: 'role' };
  assert.equal(chatWindow(closed, 20001).open, false);
});

test('chatWindow round at speed 0.4', () => {
  const s: PlayerState = { ...base(), phase: 'round', step: 'accuse', t0: 20000, dur: 6000 };
  assert.deepEqual(chatWindow(s, 20001), { open: true, openAt: 20000, closesAt: 26000 });
});

test('chatWindow puzzle at speed 1 and 0.4', () => {
  const full = 2500 + 1700 + 15000;
  const s: PlayerState = { ...base(), phase: 'puzzle', step: 'watch', t0: 1000, dur: full, wans: 15000 };
  const w = chatWindow(s, 1000 + full - 15000 + 1);
  assert.deepEqual(w, { open: true, openAt: 1000 + full - 15000, closesAt: 1000 + full });
  assert.equal(chatWindow(s, 1001).open, false);
  const fast: PlayerState = { ...s, dur: full * 0.4, wans: 6000 };
  const wf = chatWindow(fast, 1000 + full * 0.4 - 6000 + 1);
  assert.equal(wf.open, true);
  assert.equal(wf.openAt, 1000 + full * 0.4 - 6000);
});

test('chatWindow never open in join/wait/final', () => {
  for (const phase of ['join', 'wait', 'final'] as const) {
    const s: PlayerState = { ...base(), phase, step: 'accuse', t0: 1000, dur: 15000, wans: 15000 };
    assert.equal(chatWindow(s, 1001).open, false);
  }
});

// ---- Wave 1 review regression pins (additive; existing tests untouched) ----

test('R1-1 future line before round_start is buffered and adopted', () => {
  let s = base();
  s = playerReducer(s, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  s = playerReducer(s, ev('line', { r: 1, order: [1, 0, 2], at: 0 }));
  assert.equal(s.line, undefined);
  assert.deepEqual(s.pendingLine, { order: [1, 0, 2], at: 0, r: 1 });
  s = playerReducer(s, ev('round_start', { r: 1, t0: 9000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.deepEqual(s.line, { order: [1, 0, 2], at: 0, r: 1 });
  assert.equal(s.pendingLine, undefined);
});

test('R1-1 stale pendingLine for round 0 does not survive round_start for round 1', () => {
  let s: PlayerState = { ...base(), r: 0, pendingLine: { order: [0, 1], at: 0, r: 0 } };
  s = playerReducer(s, ev('round_start', { r: 1, t0: 9000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.equal(s.pendingLine, undefined);
  assert.equal(s.line, undefined);
});

test('R1-2 stale round_start with older r is ignored', () => {
  let s = base();
  s = playerReducer(s, ev('round_start', { r: 1, t0: 9000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  s = playerReducer(s, ev('order', { r: 1, order: [0, 1, 2] }));
  s = playerReducer(s, ev('line', { r: 1, order: [1, 0, 2], at: 0 }));
  const before = s;
  const after = playerReducer(s, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.deepEqual(after, before);
});

test('R1-3 remote chat with slot -1 is rejected', () => {
  const s = base();
  const after = playerReducer(s, ev('chat', { slot: -1, text: 'sys?' }, 7777));
  assert.deepEqual(after.chat, []);
  assert.equal(after.lastChatGroup, 0);
});

test('R5-6 round chat closes at the deadline even with a missed result', () => {
  const s: PlayerState = { ...base(), phase: 'round', step: 'accuse', t0: 20000, dur: 15000 };
  assert.equal(chatWindow(s, 20001).open, true);
  assert.equal(chatWindow(s, 35000).open, false);
  assert.equal(chatWindow(s, 40000).open, false);
  assert.deepEqual(chatWindow(s, 40000), { open: false, openAt: 20000, closesAt: 35000 });
});

test('R5-5 stale accuse_open with different r is ignored', () => {
  let s = base();
  s = playerReducer(s, ev('round_start', { r: 1, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  const chatLen = s.chat.length;
  const after = playerReducer(s, ev('accuse_open', { r: 0, t0: 20000, dur: 15000 }));
  assert.equal(after.step, 'role');
  assert.equal(after.r, 1);
  assert.equal(after.t0, 1000);
  assert.equal(after.chat.length, chatLen);
  const waiting = playerReducer(base(), ev('accuse_open', { r: 0, t0: 20000, dur: 15000 }));
  assert.deepEqual(waiting, base());
});

test('R5-8 puzzle before puzzle_start for the same p survives it', () => {
  let s = base();
  const pz = { p: 1, names: [0, 1, 2], ops: [{ op: 'deq' }], ask: 'front', opts: [[1], [0], [2], [3]] };
  s = playerReducer(s, ev('puzzle', pz));
  assert.deepEqual(s.puzzle, pz);
  s = playerReducer(s, ev('puzzle_start', { p: 1, t0: 50000, dur: 2500 + 1700 + 15000, wans: 15000 }));
  assert.deepEqual(s.puzzle, pz);
});

test('R5-8 stale puzzle and line older than current are ignored', () => {
  let s = base();
  s = playerReducer(s, ev('puzzle_start', { p: 1, t0: 1000, dur: 20000, wans: 15000 }));
  const pz1 = { p: 1, names: [0, 1, 2], ops: [{ op: 'deq' }], ask: 'front', opts: [[1], [0], [2], [3]] };
  s = playerReducer(s, ev('puzzle', pz1));
  const afterPz = playerReducer(s, ev('puzzle', { p: 0, names: [0, 1], ops: [{ op: 'deq' }], ask: 'front', opts: [[0], [1], [2], [3]] }));
  assert.deepEqual(afterPz.puzzle, pz1);
  let r = base();
  r = playerReducer(r, ev('round_start', { r: 1, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  const afterLine = playerReducer(r, ev('line', { r: 0, order: [0, 1], at: 0 }));
  assert.equal(afterLine.line, undefined);
  assert.equal(afterLine.pendingLine, undefined);
});

// ---- 2026-10-15 review fixes: D42 sys lines, channel trust, -1 group guard ----

test('D42 round_start appends the round sys line with the group name', () => {
  let s: PlayerState = { ...base(), slot: 2, g: 1, grp: [0, 0, 1] };
  s = playerReducer(s, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.ok(s.chat.some((c) => c.slot === -1 && c.text === 'Round 1 · Grupo Taho'), JSON.stringify(s.chat));
  s = playerReducer(s, ev('round_start', { r: 2, t0: 9000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.ok(s.chat.some((c) => c.slot === -1 && c.text === 'Round 3 · Grupo Taho'), JSON.stringify(s.chat));
  assert.equal(s.chat.filter((c) => c.slot === -1).length, 2);
});

test('D42 round sys line derives the group from grp when g is unknown', () => {
  const s: PlayerState = { ...base(), slot: 3, g: undefined, grp: [0, 0, 1, 1] };
  const after = playerReducer(s, ev('round_start', { r: 1, t0: 5000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.ok(after.chat.some((c) => c.slot === -1 && c.text === 'Round 2 · Grupo Taho'), JSON.stringify(after.chat));
});

test('D42 puzzle_start appends the puzzle sys line (1-based)', () => {
  let s = base();
  s = playerReducer(s, ev('puzzle_start', { p: 0, t0: 1000, dur: 2500 + 1700 + 15000, wans: 15000 }));
  assert.ok(s.chat.some((c) => c.slot === -1 && c.text === 'Puzzle 1 / 3'), JSON.stringify(s.chat));
  s = playerReducer(s, ev('puzzle_start', { p: 2, t0: 40000, dur: 2500 + 1700 * 5 + 15000, wans: 15000 }));
  assert.ok(s.chat.some((c) => c.slot === -1 && c.text === 'Puzzle 3 / 3'), JSON.stringify(s.chat));
  assert.equal(s.chat.filter((c) => c.slot === -1).length, 2);
});

test('D42 no sys line for a stale or malformed round_start / puzzle_start', () => {
  let s: PlayerState = { ...base(), slot: 2, g: 1, grp: [0, 0, 1] };
  s = playerReducer(s, ev('round_start', { r: 1, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  const before = s.chat;
  assert.deepEqual(playerReducer(s, ev('round_start', { r: 0, t0: 9000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 })).chat, before);
  assert.deepEqual(playerReducer(s, ev('round_start', { r: 0 })).chat, before);
  assert.deepEqual(playerReducer(s, ev('puzzle_start', { p: 1 })).chat, before);
});

test('D3 group guard: hasGroup rejects -1, undefined and non-integers', () => {
  assert.equal(hasGroup(0), true);
  assert.equal(hasGroup(11), true);
  assert.equal(hasGroup(-1), false);
  assert.equal(hasGroup(undefined), false);
  assert.equal(hasGroup(1.5), false);
  assert.equal(hasGroup(Number.NaN), false);
  assert.equal(hasGroup('0'), false);
});

test('D3 slot in no group: no round sys line, never a bogus group name', () => {
  const noGroup: PlayerState = { ...base(), slot: 4, g: -1, grp: [0, 0, 1, 1, -1, 0] };
  const after = playerReducer(noGroup, ev('round_start', { r: 0, t0: 1000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  const lines = after.chat.map((c) => c.text);
  assert.ok(!lines.some((t) => t.indexOf('Grupo') !== -1 || t.indexOf('undefined') !== -1));
  assert.deepEqual(lines, []);
  assert.equal(hasGroup(after.g), false);
});

test('D3 a sync that reports g = -1 stores it and invents no group name', () => {
  const sync = {
    phase: 'round', step: 'role', r: 0, p: 0, t0: 1000, dur: 0,
    slot: 4, g: -1, nicks: ['a', 'b', 'c', 'd', 'e'], grp: [0, 0, 1, 1, -1, 0],
    role: 'I', wr: 3500, wa: 4000, wm: 8000, wc: 15000,
    tot: [0, 0, 0, 0, 0, 0], rk: [1, 1, 1, 1, 1, 1], mv: [0, 0, 0, 0, 0, 0],
    chatOn: true, answered: false, serverNow: 2000,
  };
  const s = playerReducer(base(), ev('sync', sync));
  assert.equal(s.g, -1);
  assert.equal(hasGroup(s.g), false);
  assert.deepEqual(s.chat, []);
  // the next round_start must not invent a group name for a slot that is in no group
  const round1 = playerReducer(s, ev('round_start', { r: 1, t0: 50_000, wr: 3500, wa: 4000, wm: 8000, wc: 15000 }));
  assert.deepEqual(round1.chat.map((c) => c.text), []);
});

test('trust: a host-only event only applies from its own channel', () => {
  const room = ['start', 'round_start', 'accuse_open', 'result', 'puzzle_start', 'puzzle_result', 'chat_toggle', 'final'];
  const priv = ['you', 'role', 'sync'];
  const grp = ['order', 'line', 'puzzle', 'chat'];
  const kinds = ['room', 'priv', 'grp'] as const;
  const events: Record<string, string[]> = { room, priv, grp };
  for (const kind of kinds) {
    for (const event of events[kind]!) {
      assert.equal(channelAllowsEvent(kind, event), true, `${kind}:${event} is its own channel's event`);
      for (const other of kinds) {
        if (other === kind) continue;
        assert.equal(channelAllowsEvent(other, event), false, `${other}:${event} is ignored`);
      }
    }
  }
  for (const kind of kinds) {
    assert.equal(channelAllowsEvent(kind, 'nope'), false);
    assert.equal(channelAllowsEvent(kind, ''), false);
  }
});
