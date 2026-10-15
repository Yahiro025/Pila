# CLAUDE.md

Plan overrides: docs/superpowers/plans/2026-10-15-pila-build.md and docs/DECISIONS.md win over this file. Changed: chat cooldown (D1), engine is lib/engine/ (D35), art folders per plan Tasks 1.9 to 1.14, build order is the plan's waves.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Sources
- Spec: `Pila Build Spec (1 hour, free tier, 60 players).md`. Source of truth for rules, architecture and protocol. Section numbers in this file refer to it.
- `pila-demo.html`: UI, CSS, Taglish copy and game logic. Port it, do not redesign. Key names: `closing` (closing lines), `scoreRound`, `rankCardHTML`, `LineView`, `renderChat`.
- Spec section 14 expects `SPEC.md` and `reference/pila-demo.html`. Today both files sit at the repo root under their original names. Use those until they move.
- Six `ChatGPT Image *.png` files: transparent sprite sheets, not app code. Proposed (not yet confirmed by the user): slice each sheet into one transparent PNG per sprite in `public/assets/`, in subfolders by content (characters, badges, queue, roles, ui, backdrops). Keep the source PNGs at the repo root, unreferenced. Slicing is a one-off step; it adds no dependency or script to the app.

## Stack
- Next.js 15 App Router, TypeScript, client components only. No server code, Tailwind, auth or Edge Functions.
- CSS copied from `pila-demo.html` into `globals.css`.
- `@supabase/supabase-js` v2 is the only dependency beyond Next and React.
- Supabase Free, region Southeast Asia (Singapore). Tables, RLS and the eight RPCs come from the SQL in section 11. Run it in the SQL Editor. RLS stays on with no policies.

## Architecture (sections 3 to 5)
- The host browser runs the engine: `lib/engine.ts`, plain TypeScript, no React. The host page calls `engine.tick()` and `engine.onActions(rows)`.
- Players are thin clients. Their RPCs are `server_now`, `join_room` and `submit_action`, and they listen to Broadcast. Exception: chat is a client broadcast on `grp-{code}-{g}`.
- Time comes only from `lib/clock.ts` (server offset, `SPEED` constant, `?fast=1` on `/host`). The engine never reads the clock directly.
- Every host send goes through `lib/send.ts`, the pacing queue (section 4 rules 1 to 7). Player chat is limited in the client (one message per 4 s), not by that queue.
- Scoring is one pure function in `lib/score.ts`. Shared types are in `lib/types.ts`.
- Channels: `room-{code}`, `grp-{code}-{g}`, `p-{pid}`. Event names and payloads are in the section 4 table. Privates go over the REST path: `channel.httpSend` if the client has it, else `send` on an unsubscribed channel.

## Non-negotiables
- Never cut: the pacing queue, the server clock, the 60-player cap (`join_room` raises `full`), the bot test.
- Before the `result` or `puzzle_result` event, no message on any channel may carry the Sumingit slot or a puzzle answer. This covers `sync` and all privates.
- Payloads use slot numbers (0 to 59). Names go out only in `start`.
- The host key lives only in the host's `localStorage`.

## Workflow
- Build in the section 10 order. Stop at each gate and show the result.
- If behind, use the section 10 cut list from the top. Never cut what the first Non-negotiables bullet names.
- Ask the user only for `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (section 11). List every other decision at the end.
- Bot test: `node scripts/bots.mjs <CODE> 59` against a host at `/host?fast=1`. Acceptance list: section 12.
- Unit tests for `lib/score.ts` and the ranking tie: section 12.
- `/gate` checks progress.
- Open the Supabase dashboard the day before class (section 11, step 8).
