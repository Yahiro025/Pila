import test from 'node:test';
import assert from 'node:assert/strict';
import { canSend, simulateChat } from '../lib/chat-rules';
import { PACE } from '../lib/protocol';
import { mulberry32 } from '../lib/rng';

const OPEN = 1_000_000;
const CLOSE = OPEN + 15_000;

function base(over: Record<string, number | string | boolean> = {}) {
  return {
    live: true,
    hostOn: true,
    text: 'Sige!',
    now: OPEN,
    lastSelf: Number.NEGATIVE_INFINITY,
    lastGroup: Number.NEGATIVE_INFINITY,
    openAt: OPEN,
    closesAt: CLOSE,
    g: 0,
    ...over,
  };
}

test('rejects when the window is not live (closed)', () => {
  const r = canSend(base({ live: false }));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'closed');
});

test('rejects when the host turned chat off (off)', () => {
  const r = canSend(base({ hostOn: false }));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'off');
});

test('rejects blank text (empty)', () => {
  const r = canSend(base({ text: '   ' }));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'empty');
  assert.equal(r.text, '');
});

test('rejects inside the per-player cooldown (self)', () => {
  const now = OPEN + 5_000;
  const r = canSend(base({ now, lastSelf: now - (PACE.CHAT_COOLDOWN_MS - 1) }));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'self');
});

test('rejects inside the group gap (group)', () => {
  const now = OPEN + 5_000;
  const r = canSend(base({ now, lastSelf: now - PACE.CHAT_COOLDOWN_MS, lastGroup: now - (PACE.CHAT_GROUP_GAP_MS - 1) }));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'group');
});

test('rejects within the close lead of the deadline (lead)', () => {
  const now = CLOSE - PACE.CHAT_CLOSE_LEAD_MS;
  const r = canSend(base({ now, lastSelf: now - PACE.CHAT_COOLDOWN_MS, lastGroup: now - PACE.CHAT_GROUP_GAP_MS }));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'lead');
});

test('trims and caps text at CHAT_MAX (demo sendChat parity)', () => {
  assert.equal(PACE.CHAT_MAX, 80);
  const trimmed = canSend(base({ text: '  hello  ' }));
  assert.equal(trimmed.ok, true);
  assert.equal(trimmed.text, 'hello');
  assert.equal(trimmed.reason, undefined);
  const long = canSend(base({ text: `  ${'x'.repeat(100)}  ` }));
  assert.equal(long.ok, true);
  assert.equal(long.text.length, 80);
});

test('accepts at exactly the per-player cooldown', () => {
  const now = OPEN + 9_000;
  const ok = canSend(base({ now, lastSelf: now - PACE.CHAT_COOLDOWN_MS }));
  assert.equal(ok.ok, true);
  const early = canSend(base({ now, lastSelf: now - PACE.CHAT_COOLDOWN_MS + 1 }));
  assert.equal(early.ok, false);
  assert.equal(early.reason, 'self');
});

test('accepts at exactly the group gap', () => {
  const now = OPEN + 9_000;
  const ok = canSend(base({ now, lastSelf: now - PACE.CHAT_COOLDOWN_MS, lastGroup: now - PACE.CHAT_GROUP_GAP_MS }));
  assert.equal(ok.ok, true);
  const early = canSend(base({ now, lastSelf: now - PACE.CHAT_COOLDOWN_MS, lastGroup: now - PACE.CHAT_GROUP_GAP_MS + 1 }));
  assert.equal(early.ok, false);
  assert.equal(early.reason, 'group');
});

test('group g=3 cannot send before openAt + 750 ms when nothing was seen', () => {
  // stagger base for g=3: openAt - 3000 + 3*250 = openAt - 2250, so now >= openAt + 750.
  const before = canSend(base({ g: 3, now: OPEN + 749 }));
  assert.equal(before.ok, false);
  assert.equal(before.reason, 'group');
  const at = canSend(base({ g: 3, now: OPEN + 750 }));
  assert.equal(at.ok, true);
});

test('group g=0 may send at openAt when nothing was seen', () => {
  const r = canSend(base({ g: 0, now: OPEN }));
  assert.equal(r.ok, true);
});

test('rejects at exactly closesAt - CHAT_CLOSE_LEAD_MS, accepts 1 ms earlier', () => {
  const now = CLOSE - PACE.CHAT_CLOSE_LEAD_MS;
  const atLead = canSend(base({ now, lastSelf: now - PACE.CHAT_COOLDOWN_MS, lastGroup: now - PACE.CHAT_GROUP_GAP_MS }));
  assert.equal(atLead.ok, false);
  assert.equal(atLead.reason, 'lead');
  const before = canSend(base({
    now: now - 1,
    lastSelf: now - 1 - PACE.CHAT_COOLDOWN_MS,
    lastGroup: now - 1 - PACE.CHAT_GROUP_GAP_MS,
  }));
  assert.equal(before.ok, true);
});

// Saturated chat without the stagger: every group behaves as if it last
// spoke long ago, so all groups fire at window open. Mirrors the rule checks
// of canSend minus the D1 stagger term, with the same seeded observation
// latency. Proves the stagger is what bounds the peak.
function peakNoStagger(groupSizes: number[], windowMs: number, seed: number): number {
  const rng = mulberry32(seed);
  const openAt = 0;
  const closesAt = windowMs;
  const deadline = closesAt - PACE.CHAT_CLOSE_LEAD_MS;
  const last: number[] = groupSizes.map(() => Number.NEGATIVE_INFINITY);
  const self: number[][] = groupSizes.map((size) => Array.from({ length: size }, () => Number.NEGATIVE_INFINITY));
  const sends: Array<{ t: number; cost: number }> = [];
  for (let now = openAt; now < deadline; now += 5) {
    for (let g = 0; g < groupSizes.length; g++) {
      const size = groupSizes[g]!;
      for (let m = 0; m < size; m++) {
        const observed = last[g]! + Math.floor(rng() * 5);
        const text = 'x';
        if (text.length === 0) break;
        if (now - self[g]![m]! < PACE.CHAT_COOLDOWN_MS) continue;
        if (now - observed < PACE.CHAT_GROUP_GAP_MS) break;
        self[g]![m] = now;
        last[g] = now;
        sends.push({ t: now, cost: size });
        break;
      }
    }
  }
  let peak = 0;
  for (let i = 0; i < sends.length; i++) {
    const t0 = sends[i]!.t;
    let sum = 0;
    for (let j = i; j < sends.length && sends[j]!.t < t0 + 1000; j++) sum += sends[j]!.cost;
    if (sum > peak) peak = sum;
  }
  return peak;
}

test('[RF5] saturated chat with stagger stays <= 30 events per 1 s window; without stagger it exceeds 55', () => {
  for (const per of [5, 6]) {
    const groupSizes = Array.from({ length: 12 }, () => per);
    for (let seed = 1; seed <= 20; seed++) {
      const peak = simulateChat({ groupSizes, windowMs: 15_000, seed });
      assert.ok(peak <= 30, `12x${per} seed=${seed} peak=${peak} exceeds 30`);
      const raw = peakNoStagger(groupSizes, 15_000, seed);
      assert.ok(raw > 55, `12x${per} seed=${seed} no-stagger peak=${raw} should exceed 55`);
    }
  }
});
