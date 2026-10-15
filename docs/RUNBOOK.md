# Pila runbook

Pila supports 4–60 players with a browser host and Supabase Free. The deployed website and project are listed in [DEPLOYMENT.md](DEPLOYMENT.md). Keep one host tab open, in front, and awake throughout the game. Local build gates do not change cloud configuration.

## G0 — Configure and open the app

1. Create a Supabase Free project in Southeast Asia (Singapore).
2. Run [supabase/schema.sql](../supabase/schema.sql) once in its SQL Editor. Tables keep RLS enabled and have no direct anonymous read/write policies; the RPC functions provide access.
3. Keep Realtime **Allow public access** enabled.
4. Create `.env.local` in the repository root:

   ```dotenv
   NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<publishable-or-anon-key>
   ```

5. Use Node 22 or later, run `npm ci`, then `npm run dev`.
6. Open `/host`. It must show a four-letter code. Open `/` on a phone and enter that code. Both pages must load without console errors.
7. Disable sleep on the host machine. Do not close or background the host tab. Use a separate player tab or phone to play.

Only these two public environment variables are needed. The generated host key stays in the host browser's `localStorage` under `pila:host`. Player identity is stored under `pila:<CODE>`. Clearing storage loses that browser's recovery identity.

## G1 — Probe Realtime

```powershell
node scripts/probe-realtime.mjs
```

Pass: both room broadcast and the private REST path report PASS. Resolve any project configuration or connectivity errors before running a class.

## G2 — Full game with 60 players

1. Open `/host?fast=1` and note the code. Join one real phone.
2. Run `node scripts/bots.mjs <CODE> 59`. Wait until the lobby shows 60 players, then start.
3. Attempt another join from a fresh browser identity. It must show `Puno na!` and the 60/60 overflow card.
4. Play all three rounds and three puzzles. A `final` payload must arrive and the podium must agree with the final totals.
5. Inspect the bot report: aggregate peak and bot 1's received peak must both be below 100 events per second; `CHANNEL_ERROR` count must be zero. Investigate unexpected `CLOSED` states.
6. Inspect Supabase Realtime logs: there must be **zero `tenant_events` errors**. A successful bot script alone does not prove this check.
7. In the phone's network messages, inspect each round before its result and each puzzle before its result. Roles are private; puzzle answers and explicit Sumingit fields must be absent. A `line` event revealing the visible cut inside its own group is the deliberate D32 exception.
8. In the fair round, `Walang sumingit` must earn +100 plus the timing bonus, while a named accusation earns -50. No player should be drawn as Sumingit twice.
9. Refresh the phone during a round and a puzzle. It must recover its group, role, line, and current step. Refresh the host in the lobby and during play: the same room and game must resume without a new draw or duplicate points.

This covers acceptance rows 1–9. After testing, Reset room creates a fresh room. Normal play uses `/host` without `?fast=1`; fast mode scales game durations to 40%, while pacing gaps remain unchanged.

## G3 — Host readability and secrecy

Share the host at 1920×1080 in Teams. Verify lobby, every round step, puzzle, results, and final screen fit and remain readable. In browser developer tools inspect computed `font-size` for every text element under `.host`: all must be at least 18px. No role or Sumingit identity may be displayed before the corresponding result. This covers acceptance row 10.

## G4 — Deployed rehearsal

The repository is deployed to Vercel Hobby with both environment variables configured. Updates to `main` deploy through the connected GitHub repository. After an update, refresh the host and player tabs to load the current client code. Repeat G0's page checks, G1, and G2 against the deployed URL, then repeat G3 on the actual sharing setup.

For a complete network rehearsal without browser interaction, run this command from the repository root:

```powershell
node --env-file=.env.local --import tsx scripts/live-rehearsal.ts 4
```

The script creates a disposable test room, joins the requested number of bots, and runs every round and puzzle at test speed. It reports traffic and errors, then exits. Use `60` for the capacity test. Run one rehearsal at a time because the Supabase project shares one Realtime quota across rooms. The traffic report counts Realtime broadcasts plus deliveries; database action RPCs are reported separately. A successful bot run still needs the Supabase log check in G2.

## G5 — Day before class

Open the Supabase dashboard and restore the project if paused. Confirm it is active, repeat G1, and keep a host laptop charger available. Free projects may pause after inactivity.

## Local verification

```powershell
npm run gate:0
npm run gate:1
npm run gate:2
npm run gate:3
node scripts/bots.mjs --dry ABCD 5
```

Gate 3 runs rules, TypeScript, all Node tests, full-game simulations, the host font check, and a production build. The build uses placeholder environment values when real values are absent. It proves the app builds; it does not prove real Supabase connectivity, live 60-client delivery, or Teams readability.

For review of behavior choices, see [DECISIONS.md](DECISIONS.md). New UI wording is collected in [NEW_COPY.md](NEW_COPY.md). Art is optional; see [ART.md](ART.md).

## Troubleshooting

- Join failure: check the code, internet connection, duplicate nickname, lobby state, and player cap. A returning identity can rejoin a closed room.
- Stale player screen: use `I-sync ang screen ko`; verify connectivity and keep the host running.
- Host reload: use the same browser profile and retain `pila:host`. A stored room is reattached even when its initial snapshot has not been saved.
- Realtime quota or connection errors: stop the rehearsal, inspect the Supabase logs and bot report, and resolve the cause before class.
- No room or configuration error: check the two `.env.local` values, restart Next.js after changing them, and ensure the SQL has run in the same project.
