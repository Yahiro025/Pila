// Pure helpers for scripts/bots.mjs (Task 2.10).
// Self-contained JavaScript: no imports from lib/. Chat constants mirror
// lib/chat-rules.ts via PACE (D1): 6000 ms self cooldown, 3000 ms group gap,
// 250 ms per-group stagger, 1500 ms close lead, 80 chars max.

export const CHAT_COOLDOWN_MS = 6000;
export const CHAT_GROUP_GAP_MS = 3000;
export const CHAT_GROUP_STAGGER_MS = 250;
export const CHAT_CLOSE_LEAD_MS = 1500;
export const CHAT_MAX = 80;

// Accuse: 20 percent "Walang sumingit" (-1), else a random own-group name.
export const ACCUSE_NONE_PROB = 0.2;

// Shared per-second bucket counter (D21 aggregate). Record every event with
// add(atMs); peak() is the max count in any sliding window [t, t+1000).
export function bucketCounter() {
  const times = [];
  return {
    add(at) {
      times.push(at);
    },
    count() {
      return times.length;
    },
    peak() {
      let best = 0;
      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        let c = 0;
        for (let j = 0; j < times.length; j++) {
          const x = times[j];
          if (x >= t && x < t + 1000) c++;
        }
        if (c > best) best = c;
      }
      return best;
    },
  };
}

// Random accuse pick for one bot: a slot of its own group other than itself,
// or -1 (Walang sumingit). nicks/grp are indexed by slot (from `start`).
export function pickAccuse(nicks, grp, slot, g, rng) {
  const total = Math.min(nicks.length, grp.length);
  const members = [];
  for (let s = 0; s < total; s++) {
    if (grp[s] === g && s !== slot) members.push(s);
  }
  if (members.length === 0) return -1;
  if (rng() < ACCUSE_NONE_PROB) return -1;
  return members[Math.floor(rng() * members.length)];
}

// Wait until the answer window opens, then choose a point 1..12 s into it.
export function answerDelayMs(now, opensAt, rng) {
  return Math.max(0, opensAt - now) + 1000 + rng() * 11000;
}

// CLI: node scripts/bots.mjs <CODE> <N> [--dry] (--dry in any position).
export function parseArgs(argv) {
  const rest = [];
  let dry = false;
  for (const a of argv) {
    if (a === '--dry') dry = true;
    else rest.push(a);
  }
  const code = rest[0] === undefined ? undefined : String(rest[0]).toUpperCase();
  const n = rest[1] === undefined ? undefined : Number(rest[1]);
  return { code, n, dry };
}

// Mirror of lib/chat-rules.ts canSend (same rules, same constants).
export function chatAllowed(a) {
  const text = a.text.trim().slice(0, CHAT_MAX);
  if (!a.live) return { ok: false, text, reason: 'closed' };
  if (!a.hostOn) return { ok: false, text, reason: 'off' };
  if (text.length === 0) return { ok: false, text, reason: 'empty' };
  if (a.now - a.lastSelf < CHAT_COOLDOWN_MS) return { ok: false, text, reason: 'self' };
  const effLastGroup = Math.max(a.lastGroup, a.openAt - CHAT_GROUP_GAP_MS + (a.g % 12) * CHAT_GROUP_STAGGER_MS);
  if (a.now - effLastGroup < CHAT_GROUP_GAP_MS) return { ok: false, text, reason: 'group' };
  if (!(a.now < a.closesAt - CHAT_CLOSE_LEAD_MS)) return { ok: false, text, reason: 'lead' };
  return { ok: true, text };
}
