import test from 'node:test';
import assert from 'node:assert/strict';
import * as botHelpers from '../scripts/bots-helpers.mjs';
import { bucketCounter, pickAccuse, parseArgs, chatAllowed } from '../scripts/bots-helpers.mjs';
import { canSend } from '../lib/chat-rules';

test('bucketCounter sliding peak counts events in [t, t+1000)', () => {
  const c = bucketCounter();
  assert.equal(c.peak(), 0);
  assert.equal(c.count(), 0);
  c.add(1000);
  c.add(1200);
  c.add(1500);
  c.add(2600);
  assert.equal(c.count(), 4);
  assert.equal(c.peak(), 3); // [1000, 2000) holds 1000, 1200, 1500
});

test('bucketCounter peak is 1 for isolated events', () => {
  const c = bucketCounter();
  c.add(0);
  c.add(5000);
  c.add(10000);
  assert.equal(c.peak(), 1);
});

test('bucketCounter boundary: an event at exactly t+1000 is outside [t, t+1000)', () => {
  const c = bucketCounter();
  c.add(0);
  c.add(1000);
  assert.equal(c.peak(), 1);
});

test('bucketCounter peak follows bursts, not totals', () => {
  const c = bucketCounter();
  for (let i = 0; i < 10; i++) c.add(i * 2000); // isolated
  for (let i = 0; i < 4; i++) c.add(50000 + i * 100); // burst of 4
  assert.equal(c.count(), 14);
  assert.equal(c.peak(), 4);
});

test('pickAccuse picks a member of the bot group other than itself, or -1', () => {
  const nicks = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const grp = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1];
  for (let i = 0; i < 500; i++) {
    const slot = Math.floor(Math.random() * 10);
    const g = grp[slot]!;
    const pick = pickAccuse(nicks, grp, slot, g, Math.random);
    assert.ok(Number.isInteger(pick));
    if (pick === -1) continue;
    assert.equal(grp[pick], g);
    assert.notEqual(pick, slot);
  }
});

test('pickAccuse is deterministic per rng: low roll gives -1, high roll gives a name', () => {
  const nicks = ['a', 'b', 'c', 'd', 'e'];
  const grp = [0, 0, 0, 0, 0];
  assert.equal(pickAccuse(nicks, grp, 2, 0, () => 0), -1);
  const pick = pickAccuse(nicks, grp, 2, 0, () => 0.99);
  assert.ok(pick !== -1 && pick !== 2 && grp[pick] === 0);
});

test('pickAccuse returns -1 when the bot is alone in its group', () => {
  assert.equal(pickAccuse(['a', 'b'], [0, 1], 0, 0, Math.random), -1);
});

test('parseArgs reads CODE and N with --dry anywhere', () => {
  assert.deepEqual(parseArgs(['ABCD', '5']), { code: 'ABCD', n: 5, dry: false });
  assert.deepEqual(parseArgs(['--dry', 'ABCD', '5']), { code: 'ABCD', n: 5, dry: true });
  assert.deepEqual(parseArgs(['ABCD', '5', '--dry']), { code: 'ABCD', n: 5, dry: true });
  assert.deepEqual(parseArgs(['abcd', '59']), { code: 'ABCD', n: 59, dry: false });
});

test('answerDelayMs schedules a bot answer after the answer window opens', () => {
  const helper = (botHelpers as unknown as {
    answerDelayMs?: (now: number, opensAt: number, rng: () => number) => number;
  }).answerDelayMs;
  assert.equal(typeof helper, 'function');
  assert.equal(helper?.(4000, 10000, () => 0), 7000);
  assert.equal(helper?.(11000, 10000, () => 0.5), 6500);
});

const CHAT_CASES: Array<{ name: string; a: Parameters<typeof canSend>[0] }> = [
  {
    name: 'ok',
    a: { live: true, hostOn: true, text: '  hello  ', now: 20000, lastSelf: 0, lastGroup: 0, openAt: 10000, closesAt: 40000, g: 0 },
  },
  {
    name: 'closed',
    a: { live: false, hostOn: true, text: 'hi', now: 20000, lastSelf: 0, lastGroup: 0, openAt: 10000, closesAt: 40000, g: 0 },
  },
  {
    name: 'off',
    a: { live: true, hostOn: false, text: 'hi', now: 20000, lastSelf: 0, lastGroup: 0, openAt: 10000, closesAt: 40000, g: 0 },
  },
  {
    name: 'empty',
    a: { live: true, hostOn: true, text: '   ', now: 20000, lastSelf: 0, lastGroup: 0, openAt: 10000, closesAt: 40000, g: 0 },
  },
  {
    name: 'self',
    a: { live: true, hostOn: true, text: 'hi', now: 20000, lastSelf: 19000, lastGroup: 0, openAt: 10000, closesAt: 40000, g: 0 },
  },
  {
    name: 'group',
    a: { live: true, hostOn: true, text: 'hi', now: 20000, lastSelf: 0, lastGroup: 19500, openAt: 10000, closesAt: 40000, g: 0 },
  },
  {
    name: 'stagger blocks g=3 right after open with no message seen',
    a: { live: true, hostOn: true, text: 'hi', now: 10500, lastSelf: -1e12, lastGroup: -1e12, openAt: 10000, closesAt: 25000, g: 3 },
  },
  {
    name: 'lead',
    a: { live: true, hostOn: true, text: 'hi', now: 39500, lastSelf: 0, lastGroup: 0, openAt: 10000, closesAt: 40000, g: 0 },
  },
];

for (const { name, a } of CHAT_CASES) {
  test(`chatAllowed agrees with canSend: ${name}`, () => {
    assert.deepEqual(chatAllowed(a), canSend(a));
  });
}
