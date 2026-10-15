// Bot load test (SPEC section 12, Task 2.10).
// Self-contained JavaScript: the only import besides node builtins is
// @supabase/supabase-js. Env (NEXT_PUBLIC_*) comes from the environment or
// .env.local at the repo root. Pure helpers live in ./bots-helpers.mjs.
//
// Usage: node scripts/bots.mjs <CODE> <N> [--dry]
//
// Each bot joins as bot1..botN with a random pid, waits a random 0-2 s
// jitter before joining channels, then plays like the spec bots with the
// plan corrections: on round_start it computes galawAt = t0 + wr + wa and,
// when its role is S, cuts at galawAt + 1..3 s (30% bluff) with an `at` that
// is valid for its own index; on accuse_open it accuses after 1..12 s using
// the slots of its own group from `start`; on puzzle it answers a random
// option after 1..12 s; it chats only when chatAllowed passes, attempting
// every 250 ms.
//
// Aggregate counter (D21/D56): count every Realtime delivery plus each distinct
// host broadcast once (channel + event + payload). SQL action RPCs are reported
// separately: they do not consume the Realtime message quota. Exit 1 when the
// aggregate peak >= 100/s, bot-1 received peak >= 100/s, any CHANNEL_ERROR,
// or no `final` arrives before the timeout. --dry prints the plan and exits 0.
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerDelayMs, bucketCounter, chatAllowed, parseArgs, pickAccuse } from './bots-helpers.mjs';

const JOIN_JITTER_MS = 2000;
const GAME_TIMEOUT_MS = 20 * 60 * 1000;
const FINAL_GRACE_MS = 5000;
const CHAT_TICK_MS = 250;

const CHAT_TEXTS = ['kamusta!', 'sino kaya?', 'hula ko na', 'tingin ko alam ko na', 'gl all!', 'bantay kayo'];

const roomTopic = (code) => `room-${code}`;
const grpTopic = (code, g) => `grp-${code}-${g}`;
const privTopic = (pid) => `p-${pid}`;

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, ms));
  });
}

function loadEnv() {
  const env = { ...process.env };
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const p = join(dirname(fileURLToPath(import.meta.url)), '..', '.env.local');
    let text = '';
    try {
      text = readFileSync(p, 'utf8');
    } catch {
      text = '';
    }
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      const k = m[1];
      if (k === undefined || env[k] !== undefined) continue;
      let v = m[2] ?? '';
      if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
        v = v.slice(1, -1);
      }
      env[k] = v;
    }
  }
  return env;
}

function printDry(code, n) {
  const c = code ?? '<CODE>';
  const count = Number.isInteger(n) ? String(n) : '<N>';
  console.log(`bots dry plan: code=${c} n=${count}`);
  console.log('no network calls in --dry mode');
  console.log(`- join bot1..bot${count} (random UUID pids) via join_room`);
  console.log('- random 0-2 s jitter before joining room/p-* channels, grp after you');
  console.log('- round: galawAt = round_start.t0 + wr + wa; S cuts at galawAt + 1..3 s (30% bluff, valid at)');
  console.log('- accuse: random own-group slot or -1 at accuse_open + 1..12 s');
  console.log('- puzzle: random option 1..12 s after the answer window opens');
  console.log('- chat: attempt every 250 ms, send only when chatAllowed (6000/3000/250/1500 ms rules)');
  console.log('- aggregate: every Realtime receive + each distinct host broadcast once; action RPCs reported separately');
  console.log('- fail when aggregate peak >= 100/s, bot-1 peak >= 100/s, or any CHANNEL_ERROR');
}

async function runBot(i, ctx) {
  const { code, url, key, now } = ctx;
  const idx = i; // 0-based; bot1 has idx 0
  const nick = `bot${i + 1}`;
  const client = createClient(url, key);
  const pid = crypto.randomUUID();

  const jr = await client.rpc('join_room', { p_code: code, p_pid: pid, p_nick: nick });
  if (jr.error) throw new Error(`join failed for ${nick}: ${jr.error.message}`);

  const st = {
    slot: Number(jr.data),
    g: -1,
    role: null,
    roleR: -1,
    r: -1,
    p: -1,
    nicks: [],
    grp: [],
    order: [],
    orderR: -1,
    puzzleOpts: 4,
    armed: false,
    hostOn: true,
    chatOpenAt: 0,
    chatClosesAt: 0,
    lastSelf: Number.NEGATIVE_INFINITY,
    lastGroup: Number.NEGATIVE_INFINITY,
    grpCh: null,
    grpJoined: false,
    grpJoining: null,
    timers: [],
    chatTimer: null,
  };

  function later(ms, fn) {
    const id = setTimeout(() => {
      fn();
    }, Math.max(0, ms));
    st.timers.push(id);
  }

  async function act(kind, payload) {
    try {
      const res = await client.rpc('submit_action', { p_pid: pid, p_kind: kind, p_payload: payload });
      if (res.error) {
        ctx.sendErrors.push(`${nick} ${kind}: ${res.error.message}`);
        return;
      }
      ctx.recordSend(now(), `rpc:${kind}`);
    } catch (err) {
      ctx.sendErrors.push(`${nick} ${kind}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function scheduleCut(galawAt) {
    const delay = 1000 + Math.random() * 2000; // fire at galawAt + 1..3 s
    later(galawAt + delay - now(), () => {
      if (st.role !== 'S') return;
      if (Math.random() < 0.3) {
        void act('bluff', { r: st.r });
        return;
      }
      const atIdx = st.order.indexOf(st.slot);
      if (atIdx < 1) {
        void act('bluff', { r: st.r });
        return;
      }
      void act('cut', { r: st.r, at: Math.floor(Math.random() * atIdx) });
    });
  }

  function scheduleAccuse(openAt) {
    later(openAt + 1000 + Math.random() * 11000 - now(), () => {
      const pick = pickAccuse(st.nicks, st.grp, st.slot, st.g, Math.random);
      void act('accuse', { r: st.r, pick });
    });
  }

  function scheduleAnswer() {
    later(answerDelayMs(now(), st.chatOpenAt, Math.random), () => {
      void act('answer', { p: st.p, pick: Math.floor(Math.random() * st.puzzleOpts) });
    });
  }

  function joinGrpChannel() {
    if (st.g < 0 || st.grpJoined || st.grpJoining) return st.grpJoining ?? Promise.resolve(null);
    const p = subscribe(grpTopic(code, st.g), onEvent).then((ch) => {
      st.grpCh = ch;
      st.grpJoined = true;
      return ch;
    });
    st.grpJoining = p;
    return p;
  }

  function onEvent(ev, pl) {
    switch (ev) {
      case 'you':
        st.slot = pl.slot;
        st.g = pl.g;
        void joinGrpChannel();
        break;
      case 'start':
        st.nicks = pl.nicks;
        st.grp = pl.grp;
        if (st.slot >= 0 && st.g < 0 && pl.grp[st.slot] !== undefined) st.g = pl.grp[st.slot];
        void joinGrpChannel();
        break;
      case 'role':
        st.role = pl.role;
        st.roleR = pl.r;
        break;
      case 'round_start':
        st.r = pl.r;
        if (st.role === 'S' && st.roleR === pl.r) scheduleCut(pl.t0 + pl.wr + pl.wa);
        break;
      case 'order':
        if (pl.r === st.r) {
          st.order = pl.order;
          st.orderR = pl.r;
        }
        break;
      case 'line':
        break;
      case 'accuse_open':
        st.r = pl.r;
        st.armed = true;
        st.chatOpenAt = pl.t0;
        st.chatClosesAt = pl.t0 + pl.dur;
        scheduleAccuse(pl.t0);
        break;
      case 'result':
        st.armed = false;
        break;
      case 'puzzle_start':
        st.p = pl.p;
        st.armed = true;
        st.chatOpenAt = pl.t0 + pl.dur - pl.wans;
        st.chatClosesAt = pl.t0 + pl.dur;
        break;
      case 'puzzle':
        st.p = pl.p;
        st.puzzleOpts = Array.isArray(pl.opts) && pl.opts.length > 0 ? pl.opts.length : 4;
        scheduleAnswer();
        break;
      case 'puzzle_result':
        st.armed = false;
        break;
      case 'chat_toggle':
        st.hostOn = pl.on !== false;
        break;
      case 'chat':
        st.lastGroup = now();
        break;
      case 'final':
        st.armed = false;
        ctx.onFinal(pl);
        break;
      case 'sync':
        break;
      default:
        break;
    }
  }

  function subscribe(topic, handler) {
    return new Promise((resolve, reject) => {
      const ch = client.channel(topic);
      ch.on('broadcast', { event: '*' }, (msg) => {
        const at = now();
        ctx.recordRecv(idx, topic, msg.event, msg.payload, at);
        handler(msg.event, msg.payload);
      });
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') resolve(ch);
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          ctx.chanErrors.push(`${nick} ${topic} ${status}`);
          reject(new Error(`subscribe failed: ${topic} ${status}`));
        } else if (status === 'CLOSED') {
          ctx.closedCount.total += 1;
        }
      });
    });
  }

  await sleep(Math.floor(Math.random() * (JOIN_JITTER_MS + 1)));
  await subscribe(roomTopic(code), onEvent);
  await subscribe(privTopic(pid), onEvent);

  st.chatTimer = setInterval(() => {
    if (!st.grpCh) return;
    const t = now();
    const live = st.armed && t >= st.chatOpenAt && t < st.chatClosesAt;
    const allowed = chatAllowed({
      live,
      hostOn: st.hostOn,
      text: CHAT_TEXTS[Math.floor(Math.random() * CHAT_TEXTS.length)] ?? 'kamusta!',
      now: t,
      lastSelf: st.lastSelf,
      lastGroup: st.lastGroup,
      openAt: st.chatOpenAt,
      closesAt: st.chatClosesAt,
      g: st.g < 0 ? 0 : st.g,
    });
    if (!allowed.ok) return;
    st.lastSelf = t;
    st.lastGroup = t;
    client
      .rpc('submit_action', { p_pid: pid, p_kind: 'chat', p_payload: { text: allowed.text } })
      .then((res) => {
        if (res.error) ctx.sendErrors.push(`${nick} chat: ${res.error.message}`);
        else ctx.recordSend(t, 'rpc:chat');
      })
      .catch(() => undefined);
  }, CHAT_TICK_MS);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.dry) {
    printDry(args.code, args.n);
    process.exit(0);
  }
  if (!args.code || !Number.isInteger(args.n) || args.n < 1 || args.n > 60) {
    console.error('usage: node scripts/bots.mjs <CODE> <N> [--dry]  (N = 1..60)');
    process.exit(2);
  }
  const code = args.code;
  const n = args.n;

  const env = loadEnv();
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    console.error('bots: missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY (env or .env.local)');
    process.exit(2);
  }

  const probe = createClient(url, key);
  let offset = 0;
  try {
    const before = Date.now();
    const res = await probe.rpc('server_now');
    if (!res.error && Number.isFinite(Number(res.data))) {
      offset = Number(res.data) - (before + Date.now()) / 2;
    }
  } catch {
    offset = 0;
  }
  const now = () => Date.now() + offset;

  const aggregate = bucketCounter();
  const actionRpcs = bucketCounter();
  const traffic = [];
  const bot1recv = bucketCounter();
  let aggFirst = 0;
  let aggLast = 0;
  const seenHost = new Set();
  const ctx = {
    code,
    url,
    key,
    now,
    chanErrors: [],
    closedCount: { total: 0 },
    sendErrors: [],
    finals: 0,
    lastFinal: null,
    recordSend(at, kind) {
      if (kind.startsWith('rpc:')) {
        actionRpcs.add(at);
        return;
      }
      if (aggFirst === 0) aggFirst = at;
      aggLast = at;
      aggregate.add(at);
      traffic.push({ at, kind });
    },
    recordRecv(idx, channel, event, payload, at) {
      if (aggFirst === 0) aggFirst = at;
      aggLast = at;
      aggregate.add(at);
      traffic.push({ at, kind: `recv:${event}` });
      if (idx === 0) bot1recv.add(at);
      {
        let body = '';
        try {
          body = JSON.stringify(payload);
        } catch {
          body = String(payload);
        }
        const k = `${channel}|${event}|${body}`;
        if (!seenHost.has(k)) {
          seenHost.add(k);
          aggregate.add(at);
          traffic.push({ at, kind: `host:${event}` });
        }
      }
    },
    onFinal(pl) {
      ctx.finals += 1;
      ctx.lastFinal = pl;
      if (ctx.finals === 1) {
        setTimeout(() => {
          finish('final');
        }, FINAL_GRACE_MS);
      }
    },
  };
  let finished = false;
  function finish(why) {
    if (finished) return;
    finished = true;
    const total = aggregate.count();
    const secs = aggLast > aggFirst ? (aggLast - aggFirst) / 1000 : 0;
    const avg = secs > 0 ? total / secs : total;
    const aggPeak = aggregate.peak();
    const b1Peak = bot1recv.peak();
    const ordered = traffic.toSorted((a, b) => a.at - b.at);
    let peakStart = 0;
    let peakCount = 0;
    let end = 0;
    for (let start = 0; start < ordered.length; start++) {
      while (end < ordered.length && ordered[end].at < ordered[start].at + 1000) end++;
      if (end - start > peakCount) {
        peakStart = ordered[start].at;
        peakCount = end - start;
      }
    }
    const peakKinds = {};
    for (const item of ordered) {
      if (item.at >= peakStart && item.at < peakStart + 1000) {
        peakKinds[item.kind] = (peakKinds[item.kind] ?? 0) + 1;
      }
    }
    console.log(`bots result: code=${code} n=${n} end=${why}`);
    console.log(`aggregate: total=${total} over=${secs.toFixed(1)}s avg=${avg.toFixed(1)}/s peak=${aggPeak}/s`);
    console.log(`peak breakdown: ${JSON.stringify(peakKinds)}`);
    console.log(`database action RPCs (outside Realtime budget): total=${actionRpcs.count()} peak=${actionRpcs.peak()}/s`);
    console.log(`bot1 received: total=${bot1recv.count()} peak=${b1Peak}/s`);
    console.log(`channel errors: ${ctx.chanErrors.length} closed: ${ctx.closedCount.total}`);
    for (const e of ctx.chanErrors.slice(0, 10)) console.log(`  error: ${e}`);
    console.log(`send errors: ${ctx.sendErrors.length}`);
    for (const e of ctx.sendErrors.slice(0, 10)) console.log(`  send: ${e}`);
    console.log(`finals seen: ${ctx.finals}`);
    console.log(`final: ${ctx.lastFinal === null ? 'none' : JSON.stringify(ctx.lastFinal)}`);
    const fail =
      aggPeak >= 100 || b1Peak >= 100 || ctx.chanErrors.length > 0 || ctx.lastFinal === null ? 1 : 0;
    console.log(fail === 0 ? 'PASS' : 'FAIL');
    process.exit(fail);
  }

  setTimeout(() => {
    finish('timeout');
  }, GAME_TIMEOUT_MS);

  const starters = [];
  for (let i = 0; i < n; i++) starters.push(runBot(i, ctx));
  const settled = await Promise.allSettled(starters);
  const failed = settled.filter((s) => s.status === 'rejected');
  if (failed.length > 0) {
    for (const f of failed.slice(0, 10)) {
      console.error(`bots: ${f.status === 'rejected' ? f.reason?.message ?? f.reason : 'unknown'}`);
    }
    process.exit(1);
  }
  console.log(`bots running: code=${code} n=${n} (waiting for final, timeout ${GAME_TIMEOUT_MS / 60000} min)`);
}

void main();
