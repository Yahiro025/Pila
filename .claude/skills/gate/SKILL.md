---
name: gate
description: Check the current Pila build gate (spec section 10) and the section 12 acceptance list. Use when asked where the build stands, whether a gate passes, or whether to cut scope.
---

# Pila gate check

This skill only reports. Do not edit code or create files.

1. Re-read the spec in the repo root: `Pila Build Spec (1 hour, free tier, 60 players).md` (section 14 calls it `SPEC.md`; use whichever exists). Read section 10 (gates table and cut list), section 12 (bot test, acceptance list, unit tests) and section 4 (pacing rules, under 100 events per second).
2. Inspect the repo to find the furthest gate row reached: `lib/*.ts`, `app/`, `scripts/bots.mjs`, and whether `.env.local` exists. For `.env.local`, check only that `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set (section 11). Never print env values.
3. Run only what exists and can run, in Node:
   - The fake-action engine script from the section 10 row "12 to 27". The spec names no file, so look under `scripts/`.
   - The `lib/score.ts` unit tests from section 12: right fast answer +120, right at limit +100, wrong -50, no answer 0, Sumingit with 2 fooled +100, and a ranking tie. The spec names no test file, so find one.
   - `node scripts/bots.mjs <CODE> 59` only if the user confirms a room code and the host tab is open at `/host?fast=1` (section 12). Read peak events per second against section 4.
   Never invent results. Gates that need a browser, a phone or the Vercel URL are "not checked" unless the user reports them, and then say so.
4. Report one table:

   | gate row or acceptance # | pass / fail / not checked | one-line evidence |

   Gate rows are the section 10 minute ranges: 0 to 5, 5 to 12, 12 to 27, 27 to 45, 45 to 52, 52 to 60. Acceptance rows are section 12 #1 to #10.
5. If the user reports the build is behind (elapsed time is past a row's end minute and its gate fails), propose cut-list items from the top of section 10, one at a time, and wait for approval before the next. Never propose cutting the pacing queue, the server clock, the 60 player cap or the bot test.
