// Run the production engine against Supabase with 4..60 real clients (default 60).
// Usage: node --env-file=.env.local --import tsx scripts/live-rehearsal.ts [players]
import { spawn } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { createBackend } from '../lib/backend';
import { RealClock } from '../lib/clock';
import { createEngine } from '../lib/engine';
import { startHostLoops } from '../lib/host-loop';
import { createHostTransport } from '../lib/realtime';
import { defaultRng } from '../lib/rng';
import { SendQueue } from '../lib/send';
import { MIN_PLAYERS, MAX_PLAYERS } from '../lib/protocol';

async function main(): Promise<void> {
  const url = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const key = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];
  const count = Number(process.argv[2] ?? MAX_PLAYERS);
  if (!Number.isInteger(count) || count < MIN_PLAYERS || count > MAX_PLAYERS) throw new Error(`Player count must be ${MIN_PLAYERS}..${MAX_PLAYERS}.`);
  if (!url || !key) throw new Error('Configure the two NEXT_PUBLIC_SUPABASE variables first.');
  const client = createClient(url, key);
  const backend = createBackend(client);
  const clock = await RealClock.measure(backend, 0.4);
  const room = await backend.createRoom();
  console.log(`Live rehearsal room: ${room.code}`);
  const raw = createHostTransport(client, room.code);
  const engine = createEngine({ backend, clock, send: new SendQueue(raw, clock), rng: defaultRng, ...room, speed: 0.4 });
  const errors: unknown[] = [];
  let nextGameQueued = false;
  const unsubscribe = engine.subscribe(() => {
    if (!engine.getView().awaitingNextGame || nextGameQueued) return;
    nextGameQueued = true;
    console.log('Intermission reached; simulated host starts the next game after 3 seconds.');
    void clock.sleep(3000).then(() => engine.resume());
  });
  const stop = startHostLoops({ engine, backend, ...room, clock, onError: (error) => { errors.push(error); } });
  const bots = spawn(process.execPath, ['scripts/bots.mjs', room.code, String(count)], { stdio: 'inherit' });
  const botResult = new Promise<number>((resolve, reject) => {
    bots.once('error', reject);
    bots.once('exit', (code) => resolve(code ?? 1));
  });
  try {
    const deadline = Date.now() + 90_000;
    while (engine.getView().players.length < count) {
      if (Date.now() > deadline || bots.exitCode !== null) throw new Error('Bots did not join within 90 seconds.');
      await clock.sleep(500);
    }
    await clock.sleep(5000); // Let every bot finish its jittered channel subscriptions.
    console.log(`All ${count} clients joined; starting production engine.`);
    await engine.startGame();
    const code = await botResult;
    console.log(`Host loop errors: ${errors.length}`);
    for (const error of errors) console.error(error);
    process.exitCode = errors.length === 0 ? code : 1;
  } finally {
    stop();
    unsubscribe();
    if (bots.exitCode === null) bots.kill();
    raw.close();
    await client.removeAllChannels();
  }
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
