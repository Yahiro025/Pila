#!/usr/bin/env node
// Probe Supabase Realtime broadcast + private REST path (Task 1.5, gate G1).
// Without env it prints how to run and exits 0.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

function loadDotEnvLocal() {
  const p = join(process.cwd(), '.env.local');
  if (!existsSync(p)) return;
  try {
    const text = readFileSync(p, 'utf8');
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#') || !t.includes('=')) continue;
      const i = t.indexOf('=');
      const k = t.slice(0, i).trim();
      const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch {
    // ignore
  }
}

loadDotEnvLocal();

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

if (!url || !key) {
  console.log('probe-realtime: no Supabase env found; nothing to probe.');
  console.log('To run: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY,');
  console.log('then run: node scripts/probe-realtime.mjs');
  console.log('(Or put them in .env.local; run supabase/schema.sql first.)');
  process.exit(0);
}

let createClient;
try {
  ({ createClient } = await import('@supabase/supabase-js'));
} catch (err) {
  console.error(`FAIL: cannot import @supabase/supabase-js: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}

const code = `PROBE${Math.floor(Math.random() * 10000)}`;
const roomTopic = `room-${code}-probe`;
const privTopic = `p-probe-${Math.floor(Math.random() * 1000000)}`;

function withTimeout(promise, ms, label) {
  let id;
  const timeout = new Promise((_, reject) => {
    id = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(id));
}

try {
  const a = createClient(url, key);
  const b = createClient(url, key);

  const received = [];
  const sub = a.channel(roomTopic, { config: { broadcast: { self: false } } });
  sub.on('broadcast', { event: '*' }, (msg) => {
    received.push(msg);
  });
  await new Promise((resolve, reject) => {
    sub.subscribe((status) => {
      if (status === 'SUBSCRIBED') resolve();
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(new Error(`subscribe ${status}`));
    });
  });

  const pub = b.channel(roomTopic);
  const payload = { hello: 'probe', at: Date.now() };
  if (typeof pub.httpSend === 'function') {
    const res = await withTimeout(pub.httpSend('probe', payload), 10000, 'REST broadcast');
    if (!res.success) throw new Error(`REST broadcast failed: ${res.status} ${res.error}`);
  } else {
    const res = await withTimeout(pub.send({ type: 'broadcast', event: 'probe', payload }), 10000, 'broadcast send');
    if (res !== 'ok') throw new Error(`broadcast send failed: ${res}`);
  }

  const deadline = Date.now() + 10000;
  while (received.length === 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
  }

  // Probe the private REST path (unsubscribed channel, httpSend when present).
  const priv = b.channel(privTopic);
  if (typeof priv.httpSend === 'function') {
    const res = await withTimeout(priv.httpSend('probe-priv', { x: 1 }), 10000, 'private REST');
    if (!res.success) throw new Error(`private REST failed: ${res.status} ${res.error}`);
  } else {
    const res = await withTimeout(priv.send({ type: 'broadcast', event: 'probe-priv', payload: { x: 1 } }), 10000, 'private fallback send');
    if (res !== 'ok') throw new Error(`private fallback send failed: ${res}`);
  }

  // Exercise the unsubscribed-send fallback path even when httpSend exists
  // (mirrors the lib/realtime.ts restSend else-branch): shadow httpSend on a
  // same-topic channel so send() must carry the broadcast.
  const fb = b.channel(roomTopic);
  const savedHttpSend = fb.httpSend;
  let fallbackDelivered = false;
  try {
    fb.httpSend = undefined;
    if (typeof fb.httpSend === 'function') throw new Error('fallback shadow failed: httpSend still present');
    const res = await withTimeout(fb.send({ type: 'broadcast', event: 'probe-fallback', payload: { hello: 'fallback' } }), 10000, 'fallback send');
    if (res !== 'ok') throw new Error(`fallback send failed: ${res}`);
    const fbDeadline = Date.now() + 10000;
    while (Date.now() < fbDeadline) {
      if (received.some((m) => m && m.event === 'probe-fallback')) {
        fallbackDelivered = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  } finally {
    if (savedHttpSend !== undefined) fb.httpSend = savedHttpSend;
    await b.removeChannel(fb).catch(() => undefined);
  }
  if (!fallbackDelivered) throw new Error('fallback send path did not deliver probe-fallback');

  await a.removeChannel(sub).catch(() => undefined);
  await b.removeChannel(pub).catch(() => undefined);
  await b.removeChannel(priv).catch(() => undefined);

  if (received.length === 0) {
    console.error('FAIL: subscribed but received no broadcast within 10 s');
    process.exit(1);
  }
  console.log(`PASS: room broadcast received (${received.length} event(s)); private REST path ok; fallback send path ok`);
  process.exit(0);
} catch (err) {
  console.error(`FAIL: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
