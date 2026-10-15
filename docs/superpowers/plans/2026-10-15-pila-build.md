# Pila Build: Implementation Plan (opencode, Muse Spark 1.3 xhigh, parallel subagents)

> **For agentic workers:** This plan is executed in **opencode**. One **orchestrator** session (Muse Spark 1.3, xhigh) dispatches **subagents** with opencode's Task / `@subagent` mechanism. The superpowers skills do not exist in opencode, so Section 1 replaces `subagent-driven-development`. Steps use checkbox (`- [ ]`) syntax. Read Sections 1, 2 and 5 completely before dispatching anything.

**Goal:** Build Pila: a Next.js host page and player page backed by Supabase Free (Postgres RPC + Realtime Broadcast) for 10 to 60 players, ported from `pila-demo.html`, passing every acceptance row in spec section 12.

**Architecture:** The host browser runs a deterministic game engine (`lib/engine/*`, no React). Players are thin clients that call `submit_action` RPCs and listen to Broadcast. The host is send-only. All host sends go through one pacing queue with a hard per-second event budget. All time comes from an injected clock. Every module is written against frozen interfaces (Section 6), so many agents work in parallel on disjoint files.

**Tech Stack:** Next.js 15 (App Router, TypeScript, client components only), `@supabase/supabase-js` v2, plain CSS. Dev-only: `tsx`, `sharp` (asset slicing, outside the app). Tests: `node:test`.

**Spec:** `SPEC.md` (copy of `Pila Build Spec (1 hour, free tier, 60 players).md`). UI reference: `reference/pila-demo.html` (copy of `pila-demo.html`). Art: `reference/sheets/*.png` (copies of the six `ChatGPT Image …png` files). **Working directory:** `C:\Users\Bennett\Documents\PROJECT\pila` (Windows, Node v24.19.0, git 2.55, no Python).

**Authority order when documents disagree:** (1) this plan's Section 2 decisions and Section 6 contracts, (2) `docs/DECISIONS.md`, (3) `SPEC.md`, (4) `CLAUDE.md` (written before this plan; Step 0.11b patches it), (5) the demo for UI copy and behavior.

## Global Constraints

Copied from the spec unless marked (D-n). Every task implicitly includes this section.

- Stack: Next.js 15 App Router, TypeScript, client components only. No server code to write. `@supabase/supabase-js` v2 is the only runtime dependency besides Next and React (spec §2).
- No Tailwind, no Supabase Auth, no Edge Functions, no redesign. CSS is copied from the demo into `globals.css` (spec §2, §8). Art in Wave 4 is additive (D31).
- The engine is a plain TypeScript module with no React. The host page calls `engine.tick()` and `engine.onActions(rows, players)`. The engine never reads the clock directly: it gets `now()` from `lib/clock.ts` (spec §5 rules 1, 2; D35).
- The engine calls `host_save` after each step change. One row, one JSON, under 50 KB (spec §5 rule 3).
- All host sends go through `lib/send.ts` (spec §4 pacing rules 1 to 7): privates 25 ms apart; all privates of a round before `round_start`; never two room messages less than 1.2 s apart; group messages one group per 25 ms after the room message; chat only in the accuse window and the puzzle answer window; no Presence, no typing indicator, no read receipts; payloads under 6 KB. **Plus** a sliding-window event budget of 90 per second (D21).
- Player cap is 60. `G = max(2, round(N/5))`, group = `slot % G`. Minimum 10 players (a `MIN_PLAYERS` constant) (spec §6).
- Timings (spec §6): role 3.5 s; memorize 4 x 1 s; galaw 8 s; accuse 15 s (end early if all Inspectors answered); round result 6 s; puzzle watch 2.5 s; steps 1.7 s each; answer 15 s (end early if all answered); puzzle result 6 s; 1.5 s wait after `start`.
- Scoring (spec §7): Inspector right = +100 + round(20 x max(0, 1 - t/15000)); wrong = -50; no answer = 0; Sumingit = +50 per Inspector who is wrong or silent; puzzle right = +150, wrong or none = 0; first puzzle answer counts, last accuse counts.
- Ranking (spec §7): individual, total high to low, tie-break lower slot first, equal totals share a displayed rank (1, 2, 2, 4), `mv = prevRank - newRank`.
- Secrecy (spec §3, §4, D32): nothing secret is in any message before the `result` or `puzzle_result` event. The role goes only on `p-{pid}`. Payloads use slot numbers. Names go out in `start` (and in a private `sync`, D5). The `line` event reveals the cutter inside the cutter's own group by design (D32); it is the only allowed exception.
- Copy is Taglish copied exactly from the demo. Any string not in the demo is new copy: it goes in `NEW_STRINGS` in `lib/copy.ts` and `docs/NEW_COPY.md`.
- Host screen: no text under 18 px at 1080p, and it never shows roles or the Sumingit before the result step (spec §12 #10, §8).
- Free tier only. `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are the only values to request from the user.

## Review Focus

Failure modes the spec implies that no happy path exercises. Each has a pinned test in the owning task (marked `[RF1]` to `[RF5]`).

- **[RF1] Odd group sizes (4, 5, 6 players; 3 or 7 if `MIN_PLAYERS` is lowered).** The demo hard-codes 5 members (`st[4]`, `/ 5`, `fin.slice(0,2)`). Puzzle options must stay 4 distinct entries; group math must not assume 5. Pinned in Tasks 1.1, 1.2, 1.3.
- **[RF2] Refresh, late subscription, lost broadcast.** A phone that refreshes mid-step, subscribes to its `grp` channel after `order` went out (join jitter is 0 to 2 s), misses `you`, or loses one broadcast must reach the right screen via `hello`/`sync` or the next step event. Pinned in Tasks 1.15, 2.1, 2.4, 2.11.
- **[RF3] Host refresh (including in the lobby).** `host_load` must resume with saved absolute times, no redrawn Sumingits, no double scoring, no re-sent finished steps; a lobby refresh must keep the same room. Pinned in Tasks 2.1, 2.2, 2.4, 2.12.
- **[RF4] Bad, stale, duplicate, late-committed actions.** Cut from a non-Sumingit, invalid `at`, second cut, cut outside galaw, accuse after the window, accuse by the Sumingit, answer twice, wrong `r`/`p`, malformed payload, unknown pid, a row that commits after a higher id was already read. None may change state wrongly or crash the engine. Pinned in Tasks 1.6, 2.2, 2.3.
- **[RF5] Load.** 60 players: every 1 s window stays under 100 events counting sends plus deliveries, including saturated chat; a throttled host tab must not drift (deadline timers, `tick()` catches up). Pinned in Tasks 1.4, 1.16, 2.4, 2.10, 2.12.

---

# 1. Orchestration protocol (strict)

## 1.1 Roles

- **Orchestrator (you, the main session).** Does Wave 0 itself. Dispatches, verifies, merges, commits. **Never trusts a subagent report**: re-runs every verification command itself and reads the changed files. Owns `package.json`, lockfile, frozen contract files, `docs/DECISIONS.md`, `.opencode/agent/*`.
- **Implementer subagents.** One task each. Edit only the files in their task's `Files`. No `npm install`. No edits to frozen contract files. No git.
- **Reviewer subagents.** Read-only. Spec compliance, adversarial, secrecy, parity.

Wave 0 creates these (verify frontmatter keys against https://opencode.ai/docs/agents; if the keys differ, follow the docs; leave `model` unset so subagents inherit the xhigh Muse Spark 1.3 configuration, or set the same model id as the main session):

`.opencode/agent/impl.md`
```
---
description: Implements exactly one Pila plan task. Edits only files named in the task.
mode: subagent
---
Follow the task text literally. Read SPEC.md sections named in the task and the frozen contracts first. Write the failing test first, see it fail, implement, see it pass. Never touch files outside the task's Files list. Never run npm install. Never use git. Report in the exact format of plan section 1.4.
```
`.opencode/agent/reviewer.md`
```
---
description: Read-only reviewer for Pila. Finds defects; never edits.
mode: subagent
tools:
  write: false
  edit: false
---
Review against SPEC.md, docs/DECISIONS.md and reference/pila-demo.html only. Report concrete defects with file:line, the input that breaks, and the expected behavior. No praise, no style nits.
```

## 1.2 Waves

| Wave | Who | Parallelism | Exit gate (orchestrator runs it) |
| --- | --- | --- | --- |
| 0 | Orchestrator only | serial | `npm run gate:0` |
| 1 | 17 implementers (Tasks 1.1 to 1.17) | all at once | `npm run gate:1`; Wave 1 reviewers have no open defects |
| 2a | 10 implementers (Tasks 2.1 to 2.10) | all at once | `npm run gate:2` (sim game green); reviewers R1, R2, R4 have no open defects |
| 2b | 2 implementers (Tasks 2.11, 2.12) | parallel | `npm run tsc` and the task tests |
| 3 | Orchestrator plus 5 reviewers | reviewers parallel | `npm run gate:3`; zero open defects |
| 4 | 3 implementers (art) | parallel | `npm run gate:3` still green |
| 5 | User | n/a | `docs/RUNBOOK.md` passes against real Supabase |

If opencode runs concurrent Task calls, issue all of a wave's calls in one message. If it limits concurrency, queue in priority order. Wave 1: **1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.15, 1.16, 1.8, 1.7, 1.17** then the art tasks 1.9 to 1.14. Wave 2a: **2.1, 2.2, 2.3, 2.4** then 2.5 to 2.10.

## 1.3 Dispatch template (paste per task, fill the braces)

```
You are implementing plan task {ID} for Pila.
Repo: C:\Users\Bennett\Documents\PROJECT\pila
Read first, in order: SPEC.md {sections}, lib/types.ts, lib/protocol.ts, lib/contracts.ts, docs/DECISIONS.md, then the task text below.
Own ONLY these files: {Files}. If you need a change anywhere else, STOP and report it as BLOCKER; do not edit.
Rules: TDD (failing test, run, implement, pass). No `any`, no `@ts-ignore`, no new dependencies, no `dangerouslySetInnerHTML`, no `Math.random`/`Date.now`/`setTimeout` outside the files allowed by scripts/check-rules.mjs. Verify library APIs by reading node_modules typings; never guess an API.
Verify with: `npm run tsc:files -- <your files>` (NOT the repo-wide tsc; other tasks are in flight), `node scripts/run-tests.mjs <your test file>`, `node scripts/check-rules.mjs`.
Do not use git. Do not run npm install.
Final report format: section 1.4 of docs/superpowers/plans/2026-10-15-pila-build.md.
TASK TEXT:
{paste the task section verbatim}
```

## 1.4 Subagent report format (reject reports that miss any field)

```
FILES: <every file created/changed, one per line>
COMMANDS: <each verification command and the last 15 lines of its output, verbatim>
TESTS: <count passed / count failed>
DEVIATIONS: <anything done differently from the task text and why, or "none">
BLOCKERS: <contract problems or spec conflicts found, or "none">
UNVERIFIED: <anything not run or not checked, or "none">
```

## 1.5 Orchestrator verification loop (per task, mandatory)

1. Read the changed files. Confirm only the task's `Files` changed.
2. Re-run the task's test command and `node scripts/check-rules.mjs` yourself. Output must match the report.
3. If it fails or the report omits fields: send the failure back to the **same** subagent with the exact output. Maximum 3 fix rounds per task. After the third failure: stop and ask the user. **Never** make a failing test pass by weakening or deleting it; the test is the contract.
4. After a wave passes its gate, dispatch that wave's reviewers (Section 9). Fix every confirmed defect through the owning implementer. Re-run the gate.
5. Local commit after each green gate: `git add -A && git commit -m "wave N: <summary>"`. No push, no remote.

## 1.6 Forbidden everywhere (enforced by `scripts/check-rules.mjs`)

| Rule | Where it is allowed |
| --- | --- |
| `Math.random(` | `lib/rng.ts`, `scripts/**`, `tests/**`, `.tmp-tools/**` |
| `Date.now(` / `performance.now(` | `lib/clock.ts`, `scripts/**`, `tests/**` |
| `setTimeout(` / `setInterval(` in `lib/engine/**`, `lib/send.ts`, `lib/score.ts`, `lib/rank.ts`, `lib/rankcard.ts`, `lib/groups.ts`, `lib/puzzle.ts`, `lib/player-state.ts`, `lib/chat-rules.ts`, `lib/copy.ts` | nowhere (engine uses `clock.sleep`; the rest are pure) |
| `dangerouslySetInnerHTML`, `innerHTML` | nowhere |
| `: any`, `as any`, `@ts-ignore`, `@ts-nocheck` | nowhere |
| imports from `app/` or `components/` inside `lib/` | nowhere |
| `console.log(` in `lib/**`, `components/**`, `app/**` | nowhere (`console.warn`/`error` allowed) |
| Hardcoded Supabase URL or key | nowhere |

## 1.7 Stop-and-ask conditions (hard blockers only; spec §14: "Make every other decision yourself", D29)

Stop and ask the user (one question, continue other work meanwhile) only if: Node is below 22; `create-next-app@15` cannot scaffold even via the fallback; a library API in `node_modules` makes a Section 6 contract impossible and no additive change fixes it; or an acceptance row cannot be met without violating the spec. Everything else: decide, log in `docs/DECISIONS.md`, list in the final handoff. Contract changes are allowed **only if additive** (new optional fields, new exports); log each one.

---

# 2. Spec conflicts and decisions (binding; Wave 0 copies this table into `docs/DECISIONS.md`)

| ID | Conflict or gap | Decision |
| --- | --- | --- |
| D1 | Chat load. Spec: 1 message per 4 s per player, peak "about 75/s"; real cost per message is 1 send + (members-1) deliveries (host is send-only, D34), and 60 players, or all 12 groups at once, can send in the first second of a window. | Four client-side rules: per-player cooldown `CHAT_COOLDOWN_MS = 6000`; **group gap**: a client may not send if its group chat (own or observed) had a message in the last `CHAT_GROUP_GAP_MS = 3000`; **group stagger**: at window open each group is treated as if it last spoke at `openAt - 3000 + (g % 12) x 250 ms`, so saturated groups send 250 ms apart instead of together; chat input closes `CHAT_CLOSE_LEAD_MS = 1500` before the window deadline. Worst case: any 1 s window holds at most 4 group messages x 6 deliveries = 24 events (30 allowing latency jitter), plus one room broadcast (61) at a window edge = 85 to 91, under 100. |
| D44 | Spec §8 says the host round screen shows groups with line animation; the demo host round screen has no group grid (`glanes` is lobby-only). | Spec wins: `RoundView` shows group cards (Task 2.9). |
| D2 | Pacing rule 3 (1.2 s between room messages) vs §6 (`accuse_open` and a chat open, `result` and a chat close at the same instant). | Chat window open/close is **derived by the client** from step events and payload times. `chat_toggle` is sent only by the host's Chat ON/OFF button. |
| D3 | Group size "4 to 6" (§5) vs "4 to 7" (§9). | For 10 <= N <= 60 the formula gives 4 to 6 (tested in 1.2). Code must also work for 3 to 7. |
| D4 | `?fast=1` "40 percent speed" is ambiguous. | `SPEED = 0.4` multiplies every step duration (`clock.scale`); applies **only** on `/host`. The host sends scaled durations. Phones derive **every** boundary from payload fields (`wr`, `wa`, `wm`, `wc`, `dur`, `wans`, D36), so a phone plays correctly under fast mode. Pacing gaps (25 ms, 1.2 s, budget) are not scaled. |
| D5 | `sync` payload is "..." in §4 and names are only in `start`. | `EvSync` in `lib/protocol.ts` is fully specified and includes `nicks`, `grp`. A `hello` during the lobby is ignored (no `sync`). |
| D6 | `result` / `puzzle_result` lack totals; the rank card needs the gap to the next player and own total. | Add `tot: number[]` (total by slot) to `result`, `puzzle_result`, `final`, `sync`. |
| D7 | §1 tier table puts "Host snapshot restore" in P2 (skip); acceptance #9 requires host refresh to resume. | Acceptance wins. `host_save` / `host_load` are built. |
| D8 | `Puzzle.opts: number[][]` "4 for 'order', else single slots" vs demo (4 options for every puzzle). | Always 4 options; each option is `Slot[]` (length 1 for `front`, `rear`). `pick` is the option index. |
| D9 | Demo ranks by name with sequential ranks; spec: lower slot tie-break, shared ranks. | Follow the spec. |
| D10 | First result has no previous ranking. | `prevRank` starts `[]`; if empty, `mv` is all 0. |
| D11 | `ActionRow.created_at: string` (§5) vs "this `t` as a number" (§11). | `created_at: number` (ms, DB clock). |
| D12 | `RoundGroup.accuse` stores only the pick; the bonus needs time. | `accuse: Record<Slot, {pick; t; at?} \| undefined>`; `t` = max(0, created_at - accuseOpenAt); `at` = raw created_at. Rows later than `accuseOpenAt + accuseDur` are ignored. Last accuse wins by greater `created_at` (not arrival order, D37). |
| D13 | `puzzle_start {p, t0, dur}`: meaning of `dur`. | `dur` = total ms from `t0` to the answer deadline. Add `wans` (answer window ms, scaled). `answerOpenAt = t0 + dur - wans`. |
| D14 | When does galaw end? Spec: "8 s". | Per group: a group is **finished** 1.5 s (`CUT_SHOW_MS`, scaled) after its Sumingit's valid cut. The round's galaw ends at 8 s, or earlier at the moment **every** group is finished. A bluff, no action, or the fair round never ends it early (an early end would leak a bluff). With an unchanged line in your group you can never see an `accuse_open` before 8 s. |
| D15 | Invalid `cut.at` (non-integer, `< 0`, `>=` the Sumingit's index). | Ignored; does not consume the first-cut slot. Cuts outside the galaw step are ignored. No valid cut by the end of galaw: bluff. |
| D16 | Sumingit draw. | Pick a random unused member (repeat only if none left), swap him into base index >= 2 (demo). Order reshuffled each round. The draw is **persisted before it is sent** (D38). |
| D17 | `ask` text and difficulty labels. | `front` = demo P1 question, `rear` = P2, `order` = P3; labels `Madali`, `Medyo mahirap`, `Mahirap`. |
| D18 | Demo reveals FIFO lines progressively; spec skips the replay animation. | Result screen shows the complete FIFO lines at once (same text). |
| D19 | Demo "Tama: n / N" needs data clients lack. | Derive from `result.d` and `result.s`: Inspectors = members minus `s[g]`; right = Inspectors with `d > 0`; puzzle right = members with `d === 150`; denominators are real group sizes. |
| D20 | Host text >= 18 px (§12 #10) vs demo 10 to 44 px. | `components/host/host.css` raises every host font to >= 18 px, using only px/rem units; layout adapts. Static check plus a browser check in G3. |
| D21 | Event budget. Spec counts a 60-player broadcast as 60 events. A room message costs 61, `round_start` + 12 `order` messages cost 133, so the spec's own pacing cannot stay under 100/s. Acceptance #4 measures only bot 1's received events. | `SendQueue` enforces a sliding-window **budget of 90 events per 1000 ms** with a cost model (room = 1 + players, group = 1 + group size, private = 2, i.e. send + delivery). It waits instead of bursting; the spec's 25 ms / 25 ms / 1.2 s minimum gaps still apply. Bots report the **aggregate** (every bot send and receive, plus each distinct host message once) and bot 1's own peak. Pass: both < 100. |
| D22 | A late `grp` subscription can miss `order`; a missed `you` strands a player. | After the `grp` channel is SUBSCRIBED and the current round's `order` has not arrived, the client sends `hello` (host replies with `sync`). `start` also carries `grp[slot]`, so a missed `you` is recovered from `start` (or `sync`). The reducer is order-independent across channels. |
| D23 | `npx create-next-app@latest` may install Next 16; spec says Next 15; spec command nests `pila/pila`. | `create-next-app@15` in the current directory. |
| D24 | Join errors (dup nick, bad nick, network), "Sarado na ang lobby", sync button, root page, host reminders are not in the demo. | New strings in `NEW_STRINGS` / `docs/NEW_COPY.md`. |
| D25 | Role badge art says IMBESTIGADOR; demo copy says INSPECTOR. | Demo text stays; art is decorative (Wave 4). |
| D26 | "Kumuha ng bagong Sumingit" is optional (§6). | Not built. Pause (applies at the next step boundary), Skip, Chat ON/OFF, Reset room are built. |
| D27 | Nick input: demo `maxlength=12`, default `Tala`; SQL truncates at 16. | UI `maxlength=12`, default empty (a real player must type a name). DB unchanged. |
| D28 | Skip step. | Sets the current deadline to now; the step finishes through its normal path (galaw with no cut = bluff; accuse scores what exists). |
| D29 | Spec §14 says "stop at each gate and show me the result" and "ask me only for the two env values". | Gates are automated commands run by the orchestrator; results are shown in the final handoff. Stops only per Section 1.7. |
| D30 | 60-minute target and the P1 "build if P0 done by minute 45". | Dropped: parallel agents replace the time-box. P1 items (chat, refresh recovery) are built unconditionally in separate files so a failure cannot block P0. |
| D31 | Wave 4 art vs "Do not redesign". | The user supplied the PNG assets. Art is purely additive, optional at runtime, and removable. Layout, text and behavior do not change. |
| D32 | `line {order, at}` reveals the cutter (`order[at]`) to his group; acceptance #6 says no message before result has the Sumingit slot. | The cut is public inside the group by design (spec §4 line event, §6 "Inspectors watch the line"). Audit rule: no `s`, `sumingit`, `right`, `ans` fields and no role `S` outside `p-{pid}` before result; `line` is allowed; bluff and fair rounds must leak nothing. |
| D33 | Result row lists a Dati/Ngayon strip always (§8); demo shows it only after a cut. | Follow the demo: strip after a cut, otherwise the demo's "Walang gumalaw sa pila" line. |
| D34 | Spec: "host listens on room and the 12 grp channels". | The host is **send-only**: room messages by WebSocket publish on `room-{code}`; group and private messages by the REST path. It subscribes to nothing. Reasons: removes host delivery events, simplifies the budget. Chat flooding is bounded client-side (D1) and by the manual toggle. |
| D35 | Spec: `lib/engine.ts`, `engine.onActions(rows)`. | `lib/engine/index.ts` (folder), `onActions(rows, players)`, plus `pullAfter()`. |
| D36 | `round_start {r,t0,wa,wm,wc}`, `puzzle_start {p,t0,dur}`. | Additive: `round_start` adds `wr` (role ms, scaled); `puzzle_start` adds `wans`. |
| D37 | `host_pull` cursor `id > p_after` can skip a row that commits after a higher id (bigserial ids are issued before commit). | Pull with `after = max(0, lastActionId - PULL_OVERLAP)` (300), dedupe with `HostState.recentIds`. Accuse last-wins and answer first-wins are decided by `created_at`, not arrival order. SQL stays verbatim. |
| D38 | Host refresh safety. | `host_save` goes through one serialized queue with a sequence number (older writes are dropped). Draws (Sumingits, puzzles) are persisted **before** any send. `HostState.sentStart` marks that a step's opening sends completed. Restore keeps saved absolute times (`deadline`, `accuseOpenAt`, ...), reuses draws, resends nothing already sent, and redoes opening sends only when `sentStart` is false. |
| D39 | A lobby refresh must not create a second room. | `host_save` runs at room creation and (debounced 1 s) whenever the player list changes. On mount: `hostLoad`; if `null` but `localStorage` has `{code, hostKey}`, rebuild the lobby from `hostPull`; only call `createRoom` when storage is empty. |
| D40 | Demo keyboard shortcuts. | Keys 1 to 4 pick the cut spot (Sumingit in galaw) and the puzzle answer; `kbd` labels shown, not on phones (demo CSS). |
| D41 | Demo chips show `#t` ticket numbers (original base order) in rounds, bare positions in puzzles. | `LineView` takes optional `tickets`; round screens pass base-order tickets from `EvOrder`. |
| D42 | Demo system chat lines. | Ported as local `sys` entries (slot `-1`): `Round n · Grupo X`, `Bukas ang chat. 15 segundo.`, `Puzzle n / 3`, `Binuksan ng host ang chat.`, `Pinatay ng host ang chat.`. |
| D43 | Send failures. | `SendQueue` caches the first payload evaluation, retries `SEND_RETRIES` times, then **rejects** that call and continues. The engine retries critical room sends 3 more times, 500 ms apart, then proceeds using `clock.now()` as the send time and `console.warn`s. |

---

# 3. Wave 0: orchestrator setup (serial, you do this yourself)

- [ ] **Step 0.1: Preflight.** `node -v` (must be >= 22), `git --version`. Read `CLAUDE.md`, all of `SPEC.md`'s source file, and all of `pila-demo.html` yourself.
- [ ] **Step 0.2: Copy reference files (copy; never move or delete originals).**
  - `Pila Build Spec (1 hour, free tier, 60 players).md` to `SPEC.md`
  - `pila-demo.html` to `reference/pila-demo.html`
  - `ChatGPT Image Oct 15, 2026, 11_04_04 AM-1.png` to `reference/sheets/sheet-1-characters.png`; `…11_04_12 AM-2.png` to `sheet-2-props.png`; `…11_04_17 AM-3.png` to `sheet-3-badges-icons.png`; `…11_04_22 AM-4.png` to `sheet-4-ui-kit.png`; `…11_04_26 AM-5.png` to `sheet-5-backdrops.png`; `…11_04_29 AM-6.png` to `sheet-6-rank-scoring.png`
  - Verify with `ls -l reference reference/sheets`: 8 files, sizes equal the originals.
- [ ] **Step 0.3: Scaffold Next 15 in place.**
  ```
  npx create-next-app@15 . --ts --app --no-tailwind --no-eslint --no-src-dir --import-alias "@/*" --use-npm --yes
  ```
  If it refuses because the directory is not empty, scaffold into `.tmp-scaffold/` and copy the generated files over, never overwriting `CLAUDE.md`, `SPEC.md`, `reference/`, `.claude/`, `docs/`. Verify `package.json` has `"next": "15.x"`, `"react": "19.x"`, and `@types/node` in devDependencies.
- [ ] **Step 0.4: Dependencies and scripts.**
  ```
  npm i @supabase/supabase-js
  npm i -D tsx sharp
  ```
  `package.json` scripts:
  ```json
  "test": "node scripts/run-tests.mjs",
  "rules": "node scripts/check-rules.mjs",
  "tsc": "tsc --noEmit",
  "tsc:files": "tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler --jsx preserve --lib dom,dom.iterable,esnext",
  "gate:0": "npm run rules && npm run tsc",
  "gate:1": "npm run rules && npm run tsc && npm test",
  "gate:2": "npm run rules && npm run tsc && npm test && node --import tsx scripts/sim-game.ts",
  "gate:3": "npm run rules && npm run tsc && npm test && node --import tsx scripts/sim-game.ts && node scripts/check-host-fonts.mjs && node scripts/build-check.mjs"
  ```
- [ ] **Step 0.5: `scripts/run-tests.mjs`.** Node script: recursively lists `tests/**/*.test.ts` (optionally filtered by CLI path arguments), **exits 1 if zero files match**, then spawns `node --import tsx --test <files>` and propagates its exit code. (Node's default `--test` discovery ignores `.ts`, so a silent zero-test pass is possible; this script forbids it.) Verify with a throwaway test file, then delete it.
- [ ] **Step 0.6: `scripts/build-check.mjs`.** Sets placeholder `NEXT_PUBLIC_SUPABASE_URL=https://placeholder.supabase.co` and `NEXT_PUBLIC_SUPABASE_ANON_KEY=placeholder` when unset, then runs `next build`, propagating the exit code. (Pages must not call `getSupabase()` during render; they are `'use client'` and call it only in effects and handlers.)
- [ ] **Step 0.7: tsconfig.** Keep Next's generated file; ensure `"strict": true`, `"target": "ES2022"`; add `"exclude": ["node_modules", ".tmp-tools", ".tmp-scaffold"]`. Rule: files under `lib/`, `scripts/` and `tests/` use **relative imports** (no `@/`) so `tsx` and Node scripts resolve them. Note: `tsx` does not transform JSX when `jsx` is `preserve`, so **no runtime test may import a `.tsx` file**; components are verified by `tsc`, `next build` and reviewers.
- [ ] **Step 0.8: SQL.** Copy the SQL block of spec section 11 **verbatim** into `supabase/schema.sql`.
- [ ] **Step 0.9: Write the frozen contract files** exactly as Section 6: `lib/types.ts`, `lib/protocol.ts`, `lib/contracts.ts`, `lib/rng.ts`, and `tests/fakes/fake-clock.ts`. Run `npm run tsc`.
- [ ] **Step 0.10: Engine stubs so parallel tasks compile.** Create `lib/engine/index.ts`, `lib/engine/round.ts`, `lib/engine/puzzle.ts`, `lib/engine/final.ts`. `index.ts` exports every symbol of the "Engine module surface" block in Section 6 (functions throw `new Error('not implemented: Task 2.1')`); the three driver files export `roundDriver` / `puzzleDriver` / `finalDriver` whose methods throw `not implemented: Task 2.2` / `2.3`. Tasks 2.1 to 2.3 **overwrite** them. The final placeholder scan (Section 12) fails if `not implemented:` survives anywhere.
- [ ] **Step 0.11: `scripts/check-rules.mjs`, `scripts/check-host-fonts.mjs`.**
  - `check-rules.mjs`: walks `app/ lib/ components/ scripts/ tests/`, applies the Section 1.6 table with per-rule allow-lists, prints `file:line rule`, exits 1 on any violation. Self-test: temporarily create `lib/engine/_bad.ts` containing `Math.random()`, confirm exit 1, delete it.
  - `check-host-fonts.mjs`: reads `components/host/host.css` (if absent, exit 0 with a note), fails on **any** `font-size` or `font` shorthand size under `.host` that is not a plain `px` or `rem` number, or is `< 18px` (`rem x 16`). `em`, `%`, `vw`, `clamp()`, `var()` and keyword sizes fail.
- [ ] **Step 0.11b: Patch `CLAUDE.md`.** Insert after the header: `Plan overrides: docs/superpowers/plans/2026-10-15-pila-build.md and docs/DECISIONS.md win over this file. Changed: chat cooldown (D1), engine is lib/engine/ (D35), art folders per plan Tasks 1.9 to 1.14, build order is the plan's waves.` Do not change anything else in the file.
- [ ] **Step 0.12: `.opencode/agent/impl.md` and `reviewer.md`** (Section 1.1), `.gitignore` additions (`.tmp-tools/`, `.tmp-scaffold/`, `.env.local`), `.env.example` (two names, empty values), `docs/DECISIONS.md` (paste Section 2's table).
- [ ] **Step 0.13: Ask the user once** for the two Supabase values and tell them to run `supabase/schema.sql` in the SQL Editor with Realtime "Allow public access" ON. Do not wait: Waves 1 to 4 use fakes. Never print the key back.
- [ ] **Step 0.14: Gate and commit.** `npm run gate:0` green (note: `npm test` is not in gate 0), `git add -A && git commit -m "wave 0: scaffold + frozen contracts"`.

---

# 4. File map and ownership (one owner per file; every file any task creates is listed)

| File | Owner |
| --- | --- |
| `lib/types.ts`, `lib/protocol.ts`, `lib/contracts.ts`, `lib/rng.ts`, `tests/fakes/fake-clock.ts`, `package.json`, `scripts/check-rules.mjs`, `scripts/check-host-fonts.mjs`, `scripts/run-tests.mjs`, `scripts/build-check.mjs`, `docs/DECISIONS.md`, `.opencode/agent/*`, engine stubs (until overwritten) | Wave 0 |
| `lib/score.ts`, `lib/rank.ts`, `lib/rankcard.ts`, `tests/score.test.ts`, `tests/rank.test.ts`, `tests/rankcard.test.ts` | 1.1 |
| `lib/groups.ts`, `tests/groups.test.ts` | 1.2 |
| `lib/puzzle.ts`, `tests/puzzle.test.ts` | 1.3 |
| `lib/send.ts`, `tests/send.test.ts` | 1.4 |
| `lib/clock.ts`, `lib/supabase.ts`, `lib/backend.ts`, `lib/realtime.ts`, `scripts/probe-realtime.mjs`, `tests/backend.test.ts` | 1.5 |
| `tests/fakes/fake-backend.ts`, `tests/fakes/fake-network.ts`, `tests/fakes/recorder.ts`, `tests/fakes.test.ts` | 1.6 |
| `app/globals.css`, `components/player/player.css`, `components/host/host.css`, `app/layout.tsx`, `tests/css.test.ts` | 1.7 |
| `lib/copy.ts`, `tests/copy-parity.test.ts`, `docs/NEW_COPY.md` | 1.8 |
| `public/assets/characters/**`, `reference/sheets/manifest-1.json`, `.tmp-tools/slice-1.mjs` | 1.9 |
| `public/assets/props/**`, `manifest-2.json`, `slice-2.mjs` | 1.10 |
| `public/assets/badges/**`, `public/assets/icons/**`, `manifest-3.json`, `slice-3.mjs` | 1.11 |
| `public/assets/ui/**`, `manifest-4.json`, `slice-4.mjs` | 1.12 |
| `public/assets/backdrops/**`, `manifest-5.json`, `slice-5.mjs` | 1.13 |
| `public/assets/rank/**`, `manifest-6.json`, `slice-6.mjs` | 1.14 |
| `lib/player-state.ts`, `tests/player-state.test.ts` | 1.15 |
| `lib/chat-rules.ts`, `tests/chat-rules.test.ts` | 1.16 |
| `components/player/LineView.tsx`, `components/player/RankCard.tsx`, `components/player/BeforeAfter.tsx`, `components/player/TimerBar.tsx` | 1.17 |
| `lib/engine/index.ts`, `lib/engine/state.ts`, `lib/engine/sync.ts`, `tests/engine-core.test.ts` | 2.1 |
| `lib/engine/round.ts`, `tests/engine-round.test.ts` | 2.2 |
| `lib/engine/puzzle.ts`, `lib/engine/final.ts`, `tests/engine-puzzle.test.ts` | 2.3 |
| `tests/sim/harness.ts`, `tests/sim/audits.ts`, `tests/sim/full-game.test.ts`, `tests/sim/audits.test.ts`, `scripts/sim-game.ts` | 2.4 |
| `components/player/{Join,Waiting,RoleCard,Tandaan,Galaw}.tsx` | 2.5 |
| `components/player/{Accuse,Result,Final}.tsx` | 2.6 |
| `components/player/Puzzle.tsx` | 2.7 |
| `components/player/Chat.tsx` | 2.8 |
| `components/host/{RoundView,PuzzleView,Podium,Top10,GroupCard}.tsx`, `lib/host-banners.ts`, `tests/host-banners.test.ts` | 2.9 |
| `scripts/bots.mjs`, `scripts/bots-helpers.mjs`, `scripts/bots-helpers.d.mts`, `tests/bots-selfcheck.test.ts` | 2.10 |
| `lib/usePlayer.ts`, `app/[code]/page.tsx`, `app/page.tsx`, `components/player/PlayerApp.tsx` | 2.11 |
| `lib/host-loop.ts`, `lib/useHost.ts`, `app/host/page.tsx`, `components/host/{HostShell,Lobby,Controls}.tsx`, `tests/host-loop.test.ts` | 2.12 |
| `lib/assets.ts`, `components/Art.tsx`, `lib/asset-sizes.ts`, `scripts/gen-asset-sizes.mjs`, `docs/ART.md` | Wave 4 (4.0) |
| `components/player/*`, `components/host/*` edits limited to adding `<Art>` | 4.1, 4.2 |
| `components/player/player.css`, `components/host/host.css` (backdrop rules only) | 4.1, 4.2 |
| `docs/RUNBOOK.md`, final `docs/NEW_COPY.md` | Wave 3 |

---

# 5. Rules for shared behavior (all tasks)

1. **Engine determinism.** `rng`, `clock`, `send`, `backend` are injected. Same seed plus same actions gives the same game.
2. **Step clocks start at the actual send time.** The queue resolves each send with the server-ms it really went out. A step's `t0` and deadline come from that value, never from enqueue time. Payload factories (`() => payload`) are evaluated at send time, once.
3. **Deadlines, not counters.** Timers compare `clock.now()` to an absolute `deadline`. `engine.tick()` loops until no step is due (cap 50 transitions per call), so a throttled tab that wakes 8 s late finishes the elapsed steps on time without drift.
4. **Escape everything.** Render nicknames only as React text nodes. Nicknames can contain `<`, `&`, quotes, emoji, 16 characters.
5. **No secret before result** (D32). Violations are blockers.
6. **Order-independent clients.** Events from different channels (`room`, `grp`, `p-`) can arrive in any order. Reducers key data by `r`/`p` and never let an older or earlier event wipe newer data.
7. **Persist before send, resume without resend** (D38).
8. **Reduced motion and accessibility parity** with the demo: `prefers-reduced-motion`, `aria-live` on chat, `aria-expanded` on the chat header, focus outlines.

---

# 6. Frozen contracts (Wave 0 writes these files; copy verbatim)

### `lib/types.ts`

```ts
// Spec §5, with marked changes (D11, D12) and additive fields.
import type { ResultPayload, PuzzleResultPayload, PuzzlePayload } from './protocol';   // type-only; erased at runtime, so the protocol.ts cycle is harmless

export type Role = 'I' | 'S';              // Inspector, Sumingit
export type Slot = number;                 // 0..59, set by join_room

export type Action =
  | { kind: 'hello' }
  | { kind: 'cut';    r: number; at: number }           // new index in line (0 = front)
  | { kind: 'bluff';  r: number }
  | { kind: 'accuse'; r: number; pick: Slot | -1 }      // -1 = Walang sumingit
  | { kind: 'answer'; p: number; pick: number };        // option index

export interface ActionRow {
  id: number; pid: string; kind: Action['kind'];
  payload: Action;
  created_at: number;                                   // CHANGED (D11): ms, DB clock (host_pull `t`)
}

export interface Player { pid: string; slot: Slot; nick: string; }

export interface RoundGroup {
  g: number;
  members: Slot[];
  sumingit: Slot | -1;
  order: Slot[];
  after: Slot[];
  cutAt: number | null;
  cutTime: number | null;                               // additive: server-ms the valid cut was accepted (D14)
  accuse: Record<Slot, { pick: Slot | -1; t: number; at?: number } | undefined>;   // CHANGED (D12)
}

export type Op = { op: 'deq' } | { op: 'enq'; x: Slot };
export type Ask = 'front' | 'rear' | 'order';

export interface Puzzle {
  names: Slot[];
  ops: Op[];
  ask: Ask;
  opts: Slot[][];              // D8: always 4 options, each a Slot[]
  right: number;               // option index, never leaves the host
}

export interface HostState {
  code: string;
  hostKey: string;
  phase: 'lobby' | 'round' | 'puzzle' | 'final';
  step: string;                // 'role' | 'memorize' | 'galaw' | 'accuse' | 'result' | 'watch' | 'answer'
  r: number;                   // 0..2 rounds; reset to 0 on entering the puzzle phase, then 0..2 puzzles
  fairRound: number;
  used: Slot[];
  players: Player[];
  groups: RoundGroup[];
  puzzles: Puzzle[][];         // [g][p]
  score: number[];             // total by slot
  prevRank: number[];          // rank by slot before this result; [] before the first result (D10)
  lastActionId: number;
  chatOn: boolean;             // initial value: true
  // additive:
  drawnRound: number;          // -1 = none; round index whose Sumingit draw is persisted (D38)
  drawnPuzzles: boolean;       // puzzles drawn and persisted
  sentStart: boolean;          // the current step's opening sends completed
  stepStart: number;           // server-ms the current step began
  deadline: number;            // server-ms the current step ends (0 = none)
  galawStart: number;          // server-ms galaw began (= memorize deadline)
  accuseOpenAt: number;        // server-ms accuse_open was sent (0 = not yet)
  accuseDur: number;           // scaled accuse window ms actually sent
  answerOpenAt: number;        // server-ms the puzzle answer window opened
  pzAnswers: Record<Slot, number | undefined>;     // current puzzle, first answer wins (by created_at)
  pzAt: Record<Slot, number | undefined>;          // created_at of that answer
  recentIds: number[];         // last <= 300 processed action ids (D37)
  pauseRequested: boolean;
  paused: boolean;
  speed: number;               // 1, or 0.4 with ?fast=1 on /host (D4)
  lastResult: ResultPayload | PuzzleResultPayload | null;
  helloSeen: Record<string, number>;               // pid -> last hello server-ms (rate limit)
}

export interface PlayerState {
  code: string; pid: string; nick: string;
  slot?: Slot; g?: number;
  nicks: string[]; grp: number[];
  phase: HostState['phase'] | 'join' | 'wait';
  step: string; role?: Role;
  order: Slot[]; t0: number; dur: number;
  myScore: number; myRank: number; move: number;
  chat: Array<{ slot: Slot; text: string }>;     // slot -1 = system line (D42)
  chatOn: boolean;
  // additive:
  r: number; p: number;
  wr: number; wa: number; wm: number; wc: number; wans: number;
  orderR: number;                                // round the stored `order` belongs to (-1 = none)
  line?: { order: Slot[]; at: number; r: number };
  answered: boolean;                             // own action already sent this step
  roundResult?: ResultPayload;
  puzzleResult?: PuzzleResultPayload;
  puzzle?: PuzzlePayload;
  tot: number[]; rk: number[]; mv: number[];
  podium?: Array<[Slot, number]>;
  connection: 'ok' | 'down';
  joinError?: 'full' | 'closed' | 'dup_nick' | 'no_room' | 'bad_nick' | 'network';
  serverOffset: number;
  lastChatSelf: number; lastChatGroup: number;   // server-ms, for lib/chat-rules.ts
}
```

### `lib/protocol.ts`

```ts
import type { Slot, Role, Op, Ask, HostState } from './types';

export const MAX_PLAYERS = 60;
export const MIN_PLAYERS = 10;
export const ROUNDS = 3;
export const PUZZLES = 3;

export const T = {
  ROLE_MS: 3500, MEMORIZE_STEPS: 4, MEMORIZE_STEP_MS: 1000, GALAW_MS: 8000, CUT_SHOW_MS: 1500,
  ACCUSE_MS: 15000, ROUND_RESULT_MS: 6000,
  PUZ_WATCH_MS: 2500, PUZ_STEP_MS: 1700, PUZ_ANSWER_MS: 15000, PUZ_RESULT_MS: 6000,
  START_WAIT_MS: 1500, TICK_MS: 250,
} as const;

export const PACE = {
  PRIVATE_GAP_MS: 25, GROUP_GAP_MS: 25, ROOM_GAP_MS: 1200,
  BUDGET_EVENTS_PER_S: 90,                       // D21
  HOST_POLL_MS: 700, PULL_OVERLAP: 300,          // D37
  CHAT_COOLDOWN_MS: 6000, CHAT_GROUP_GAP_MS: 3000, CHAT_GROUP_STAGGER_MS: 250, CHAT_CLOSE_LEAD_MS: 1500, CHAT_MAX: 80,   // D1 (stagger = gap / 12 groups)
  JOIN_JITTER_MS: 2000,
  SEND_RETRIES: 2, SEND_RETRY_MS: 100,           // D43
} as const;

export const SCORE = { RIGHT_BASE: 100, SPEED_BONUS: 20, WRONG: -50, PER_FOOLED: 50, PUZZLE_RIGHT: 150, WC: 15000 } as const;

export const SPEED_FAST = 0.4;

export const GNAMES = ['Halo-halo','Taho','Isaw','Pandesal','Fishball','Turon','Balut','Mami','Sinigang','Kwek-kwek','Tokneneng','Lechon'] as const;
export const DIFF_LABELS = ['Madali','Medyo mahirap','Mahirap'] as const;

export const roomCh = (code: string) => `room-${code}`;
export const grpCh = (code: string, g: number) => `grp-${code}-${g}`;
export const pCh = (pid: string) => `p-${pid}`;

export type TopRow = [slot: Slot, total: number];

// ---- events (payloads use slot numbers) ----
export interface EvYou { slot: Slot; g: number }
export interface EvRole { r: number; role: Role }
export interface EvStart { nicks: string[]; grp: number[] }                 // index = slot
export interface EvRoundStart { r: number; t0: number; wr: number; wa: number; wm: number; wc: number }   // wr added (D36)
export interface EvOrder { r: number; order: Slot[] }
export interface EvLine { r: number; order: Slot[]; at: number }
export interface EvAccuseOpen { r: number; t0: number; dur: number }
export interface ResultPayload {
  r: number; s: number[]; d: number[]; top: TopRow[]; rk: number[]; mv: number[]; tot: number[];
}                                                                           // s[g] = Sumingit slot or -1
export interface EvPuzzleStart { p: number; t0: number; dur: number; wans: number }   // D13, D36
export interface PuzzlePayload { p: number; names: Slot[]; ops: Op[]; ask: Ask; opts: Slot[][] }
export interface PuzzleResultPayload {
  p: number; ans: number[]; d: number[]; top: TopRow[]; rk: number[]; mv: number[]; tot: number[];
}                                                                           // ans[g] = right option index
export interface EvChatToggle { on: boolean }
export interface EvChat { slot: Slot; text: string }
export interface EvFinal { podium: TopRow[]; rk: number[]; tot: number[] }

export interface EvSync {                                                  // D5, D6, D22
  phase: Exclude<HostState['phase'], 'lobby'>; step: string; r: number; p: number; t0: number; dur: number;
  slot: Slot; g: number; nicks: string[]; grp: number[];
  role?: Role;                       // own role only
  wr?: number; wa?: number; wm?: number; wc?: number; wans?: number;
  order?: Slot[]; line?: { order: Slot[]; at: number };
  puzzle?: PuzzlePayload;            // never contains `right`
  result?: ResultPayload | PuzzleResultPayload;   // only when step === 'result'
  tot: number[]; rk: number[]; mv: number[]; chatOn: boolean; answered: boolean; serverNow: number;
  podium?: TopRow[];
}

export type EventMap = {
  you: EvYou; role: EvRole; sync: EvSync;
  start: EvStart; round_start: EvRoundStart; accuse_open: EvAccuseOpen; result: ResultPayload;
  puzzle_start: EvPuzzleStart; puzzle_result: PuzzleResultPayload; chat_toggle: EvChatToggle; final: EvFinal;
  order: EvOrder; line: EvLine; puzzle: PuzzlePayload; chat: EvChat;
};
```

### `lib/rng.ts`

```ts
export type Rng = () => number;
export const defaultRng: Rng = () => Math.random();
export function mulberry32(seed: number): Rng {   // port of demo rng()
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle<T>(arr: readonly T[], rng: Rng): T[] {   // Fisher-Yates; never mutates input
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}
export const pick = <T>(arr: readonly T[], rng: Rng): T => arr[Math.floor(rng() * arr.length)]!;
```

### `lib/contracts.ts`

```ts
import type { Action, ActionRow, HostState, Slot } from './types';
import type { EventMap } from './protocol';
import type { Rng } from './rng';

export interface Clock {
  now(): number;                 // server-ms (Date.now() + offset in the real clock)
  sleep(ms: number): Promise<void>;
  scale(ms: number): number;     // ms * speed (D4)
}

export type BackendErrorCode =
  | 'no_room' | 'closed' | 'full' | 'bad_nick' | 'dup_nick'
  | 'no_player' | 'bad_kind' | 'too_big' | 'bad_key' | 'network';
export class BackendError extends Error {
  constructor(public code: BackendErrorCode, message?: string) { super(message ?? code); }
}

export interface PullResult {
  now: number;
  players: Array<{ pid: string; slot: Slot; nick: string }>;
  actions: ActionRow[];
}
export interface Backend {
  serverNow(): Promise<number>;
  createRoom(): Promise<{ code: string; hostKey: string }>;   // RPC keys are code / host_key
  joinRoom(code: string, pid: string, nick: string): Promise<Slot>;
  submitAction(pid: string, action: Action): Promise<void>;
  closeLobby(code: string, hostKey: string): Promise<void>;
  hostPull(code: string, hostKey: string, afterId: number): Promise<PullResult>;
  hostSave(code: string, hostKey: string, snap: HostState): Promise<void>;
  hostLoad(code: string, hostKey: string): Promise<HostState | null>;
}

/** Raw network sends used by SendQueue. Implementations must not pace. */
export interface RawHostTransport {
  room(event: string, payload: unknown): Promise<void>;
  group(g: number, event: string, payload: unknown): Promise<void>;
  priv(pid: string, event: string, payload: unknown): Promise<void>;
}

export interface Audience { players: number; groupSizes: number[] }

/** Paced sender the engine uses. Each call resolves with the server-ms the message actually went out, or rejects after retries (D43). */
export type Payload<T> = T | (() => T);
export interface HostSender {
  room<K extends keyof EventMap>(event: K, payload: Payload<EventMap[K]>): Promise<number>;
  group<K extends keyof EventMap>(g: number, event: K, payload: Payload<EventMap[K]>): Promise<number>;
  priv<K extends keyof EventMap>(pid: string, event: K, payload: Payload<EventMap[K]>): Promise<number>;
  setAudience(a: Audience): void;   // cost model input (D21)
  idle(): Promise<void>;
}

export type PlayerEventHandler = (event: string, payload: unknown) => void;
export interface PlayerTransport {
  joinRoom(code: string, on: PlayerEventHandler): Promise<void>;
  joinPrivate(pid: string, on: PlayerEventHandler): Promise<void>;
  joinGroup(code: string, g: number, on: PlayerEventHandler): Promise<void>;
  sendChat(code: string, g: number, payload: EventMap['chat']): Promise<void>;
  onStatus(cb: (s: 'ok' | 'down') => void): void;
  close(): void;
}

export interface EngineDeps {
  backend: Backend; send: HostSender; clock: Clock; rng: Rng;
  code: string; hostKey: string; speed: number;
}

export interface HostView {
  code: string; link: string;
  phase: HostState['phase']; step: string; r: number;
  paused: boolean; pauseRequested: boolean; chatOn: boolean;
  timer: { t0: number; dur: number } | null;
  players: Array<{ slot: Slot; nick: string; g: number | null }>;
  groups: Array<{
    g: number; name: string; order: Slot[]; answered: number; of: number;
    sumingit?: Slot | -1;            // ONLY present when step === 'result'
    cut?: boolean;                   // ONLY present when step === 'result'
  }>;
  answeredTotal: number; expectedTotal: number;
  top10: Array<{ slot: Slot; nick: string; group: number; total: number; rank: number; mv: number }>;
  podium?: Array<{ slot: Slot; nick: string; group: number; total: number }>;
  closing: boolean;                  // final step shows the closing lines
  exampleGroup: number;              // group the host animation follows (group of slot 0)
}

export interface Engine {
  onActions(rows: ActionRow[], players: PullResult['players']): void;
  pullAfter(): number;               // max(0, lastActionId - PACE.PULL_OVERLAP)  (D37)
  tick(): Promise<void>;             // loops until nothing is due (cap 50); safe every T.TICK_MS
  startGame(): Promise<void>;
  pause(): void; resume(): void; skip(): void; setChat(on: boolean): void;
  getView(): HostView;
  getState(): HostState;
  subscribe(fn: () => void): () => void;
}

/** Phase driver contract used by lib/engine/index.ts (Tasks 2.1 to 2.3). */
export interface EngineCtx {
  st: HostState; clock: Clock; send: HostSender; rng: Rng; speed: number;
  changed(): void;                   // notify UI and enqueue a host_save (serialized, D38)
  persist(): Promise<void>;          // await a host_save of the current state (used before sending a draw)
  slotOf(pid: string): Slot | undefined;
  pidOf(slot: Slot): string | undefined;
  critical<T>(fn: () => Promise<T>, fallback: () => T): Promise<T>;   // D43 retry wrapper for critical room sends
}
export interface Driver {
  /** Begin `step`. With restore=true: if st.sentStart is true do nothing; else redo only the opening sends from the saved draw (D38). */
  enter(ctx: EngineCtx, step: string, opts?: { restore?: boolean }): Promise<void>;
  /** Called once per pulled, de-duplicated row in id order. Must silently ignore invalid or stale rows ([RF4]). */
  onAction(ctx: EngineCtx, row: ActionRow): void;
  /** One transition at most per call. 'advanced' = a step changed; 'idle' = nothing due; 'done' = whole phase finished. */
  tick(ctx: EngineCtx): Promise<'idle' | 'advanced' | 'done'>;
  skip(ctx: EngineCtx): void;
}
```

### Engine module surface (what Wave 0's stub `lib/engine/index.ts` exports and Task 2.1 implements)

```ts
export interface Drivers { round: Driver; puzzle: Driver; final: Driver }
export function createEngine(deps: EngineDeps, restored?: HostState, drivers?: Drivers): Engine;
export function initialState(code: string, hostKey: string, speed: number): HostState;
export function serializeState(st: HostState): string;
export function restoreState(json: string): HostState;
export function buildSync(st: HostState, slot: Slot): EvSync;
export function buildView(st: HostState): HostView;
```

### `tests/fakes/fake-clock.ts` (Wave 0 writes it; used by 1.4, 1.6, 2.x)

```ts
import type { Clock } from '../../lib/contracts';

export class FakeClock implements Clock {
  private t: number;
  private sleepers: Array<{ due: number; seq: number; resolve: () => void }> = [];
  private seq = 0;
  constructor(start = 1_000_000, private speed = 1) { this.t = start; }
  now() { return this.t; }
  scale(ms: number) { return ms * this.speed; }
  sleep(ms: number) {
    return new Promise<void>((resolve) => { this.sleepers.push({ due: this.t + Math.max(0, ms), seq: this.seq++, resolve }); });
  }
  async advance(ms: number) {
    const target = this.t + ms;
    for (;;) {
      await new Promise<void>((r) => setImmediate(r));
      const due = this.sleepers.filter((s) => s.due <= target).sort((a, b) => a.due - b.due || a.seq - b.seq)[0];
      if (!due) break;
      this.sleepers = this.sleepers.filter((s) => s !== due);
      this.t = Math.max(this.t, due.due);
      due.resolve();
    }
    await new Promise<void>((r) => setImmediate(r));
    this.t = target;
  }
}
```

---

# 7. Wave 1 tasks (parallel; pure logic, infrastructure, CSS, copy, primitives, assets)

Per-task verification: `npm run tsc:files -- <own files>`, `node scripts/run-tests.mjs <own test file>`, `node scripts/check-rules.mjs`. Imports in tests are relative.

## Task 1.1: Scoring, ranking, rank card [RF1]

**Files:** Create `lib/score.ts`, `lib/rank.ts`, `lib/rankcard.ts`, `tests/score.test.ts`, `tests/rank.test.ts`, `tests/rankcard.test.ts`. Spec §7.

**Interfaces:**
- Produces:
  ```ts
  // lib/score.ts
  export function scoreRound(g: RoundGroup): Record<Slot, number>;        // delta by slot; every member is a key
  export function scorePuzzle(members: Slot[], right: number, picks: Record<Slot, number | undefined>): Record<Slot, number>;
  // lib/rank.ts
  export function rankSlots(totals: number[]): { rk: number[]; order: Slot[] };   // rk by slot (shared ranks); order = slots best to worst
  export function rankMoves(prevRank: number[], rk: number[]): number[];          // [] prev => zeros (D10)
  export function topN(totals: number[], n: number): Array<[Slot, number]>;
  // lib/rankcard.ts (pure; used by RankCard and Result screens)
  export interface RankCardData {
    rank: number; total: number; move: number; myScore: number;
    top3: Array<{ slot: Slot; total: number }>;
    gap: { lead: boolean; by: number; slot: Slot; rank: number } | null;   // null only when there is a single player
  }
  export function buildRankCard(tot: number[], mv: number[], mySlot: Slot): RankCardData;
  ```
- Consumes: `RoundGroup`, `Slot`; `SCORE`.

Behavior: right answer for Inspectors is `g.sumingit` if `g.cutAt !== null` and `g.sumingit !== -1`, else `-1`. Inspectors = `members` minus `sumingit`. The Sumingit's own `accuse` entry is ignored. Bonus: `max(0, 1 - max(0,t)/WC)`. Sumingit gets `PER_FOOLED x (Inspectors wrong or silent)`. `buildRankCard`: `rank` from `rankSlots`; `total` = number of players; `move = mv[mySlot]`; gap: if rank is 1 then `{lead:true, by: myScore - total of the player ranked next in order, slot, rank}` else the player immediately before me in `order`: `{lead:false, by: theirTotal - myScore, slot, rank}`.

- [ ] **Step 1: Failing tests.** `tests/score.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreRound, scorePuzzle } from '../lib/score';
import type { RoundGroup } from '../lib/types';

const base = (o: Partial<RoundGroup> = {}): RoundGroup => ({
  g: 0, members: [0, 1, 2, 3, 4], sumingit: 2, order: [0, 1, 2, 3, 4], after: [0, 2, 1, 3, 4],
  cutAt: 1, cutTime: 0, accuse: {}, ...o,
});

test('right and fast = 120', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: 0 } } }))[0], 120); });
test('right at the limit = 100', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: 15000 } } }))[0], 100); });
test('right at 7500 ms = 110', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: 7500 } } }))[0], 110); });
test('right at 3333 ms rounds to 116', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: 3333 } } }))[0], 116); });
test('negative t clamps to full bonus', () => { assert.equal(scoreRound(base({ accuse: { 0: { pick: 2, t: -40 } } }))[0], 120); });
test('wrong name = -50', () => { assert.equal(scoreRound(base({ accuse: { 1: { pick: 3, t: 1000 } } }))[1], -50); });
test('Walang sumingit when someone cut = -50', () => { assert.equal(scoreRound(base({ accuse: { 1: { pick: -1, t: 1000 } } }))[1], -50); });
test('no answer = 0', () => { assert.equal(scoreRound(base())[3], 0); });
test('Sumingit earns +50 per wrong or silent Inspector (2 fooled = +100)', () => {
  const d = scoreRound(base({ accuse: { 0: { pick: 2, t: 0 }, 1: { pick: 4, t: 0 }, 4: { pick: 2, t: 0 } } }));
  assert.equal(d[2], 100);   // slot 1 wrong, slot 3 silent
});
test('Sumingit max is +200 with 5 members', () => { assert.equal(scoreRound(base())[2], 200); });
test('bluff: right answer is -1', () => {
  const g = base({ cutAt: null, cutTime: null, after: [0, 1, 2, 3, 4], accuse: { 0: { pick: -1, t: 0 }, 1: { pick: 2, t: 0 } } });
  const d = scoreRound(g);
  assert.equal(d[0], 120);
  assert.equal(d[1], -50);
  assert.equal(d[2], 150);   // slots 1, 3, 4 wrong or silent
});
test('fair round: sumingit -1, -1 is right, a name is -50, no bonus entry', () => {
  const g = base({ sumingit: -1, cutAt: null, cutTime: null, accuse: { 0: { pick: -1, t: 0 }, 1: { pick: 3, t: 0 } } });
  const d = scoreRound(g);
  assert.equal(d[0], 120); assert.equal(d[1], -50); assert.equal(d[2], 0);
  assert.deepEqual(Object.keys(d).map(Number).sort(), [0, 1, 2, 3, 4]);
});
test("the Sumingit's own accuse row is ignored", () => { assert.equal(scoreRound(base({ accuse: { 2: { pick: 2, t: 0 } } }))[2], 200); });
test('[RF1] group of 4: 2 silent Inspectors = +100 for the Sumingit', () => {
  const g = base({ members: [0, 1, 2, 3], sumingit: 3, order: [0, 1, 2, 3], after: [0, 3, 1, 2], cutAt: 1, accuse: { 0: { pick: 3, t: 0 } } });
  const d = scoreRound(g);
  assert.equal(d[0], 120); assert.equal(d[3], 100);
});
test('[RF1] group of 3 active players: max Sumingit bonus is +100', () => {
  const g = base({ members: [0, 1, 2], sumingit: 2, order: [0, 1, 2], after: [0, 2, 1], cutAt: 1 });
  assert.equal(scoreRound(g)[2], 100);
});
test('[RF1] group of 6: max Sumingit bonus is +250', () => {
  const g = base({ members: [0, 1, 2, 3, 4, 5], order: [0, 1, 2, 3, 4, 5], after: [0, 2, 1, 3, 4, 5] });
  assert.equal(scoreRound(g)[2], 250);
});
test('puzzle: right +150, wrong 0, none 0', () => {
  assert.deepEqual(scorePuzzle([0, 1, 2], 2, { 0: 2, 1: 0 }), { 0: 150, 1: 0, 2: 0 });
});
```

`tests/rank.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { rankSlots, rankMoves, topN } from '../lib/rank';

test('shared ranks 1,2,2,4', () => {
  const { rk, order } = rankSlots([300, 200, 200, 100]);
  assert.deepEqual(rk, [1, 2, 2, 4]); assert.deepEqual(order, [0, 1, 2, 3]);
});
test('tie-break is lower slot first in order, shared displayed rank', () => {
  const { rk, order } = rankSlots([100, 300, 300, 100]);
  assert.deepEqual(order, [1, 2, 0, 3]); assert.deepEqual(rk, [3, 1, 1, 3]);
});
test('all zero => everyone rank 1', () => { assert.deepEqual(rankSlots([0, 0, 0]).rk, [1, 1, 1]); });
test('moves: positive means up', () => { assert.deepEqual(rankMoves([1, 2, 3], [2, 1, 3]), [-1, 1, 0]); });
test('first result has no previous ranking (D10)', () => { assert.deepEqual(rankMoves([], [1, 2, 3]), [0, 0, 0]); });
test('topN returns [slot,total] best first', () => { assert.deepEqual(topN([10, 50, 30], 2), [[1, 50], [2, 30]]); });
test('60 players: ranks within 1..60', () => {
  const totals = Array.from({ length: 60 }, (_, i) => ((i * 37) % 11) * 10);
  assert.ok(rankSlots(totals).rk.every((x) => x >= 1 && x <= 60));
});
```

`tests/rankcard.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRankCard } from '../lib/rankcard';

const tot = [300, 200, 200, 100];
const mv = [0, 0, 0, 0];
test('leader: lead of 100 over slot 1', () => {
  const c = buildRankCard(tot, mv, 0);
  assert.equal(c.rank, 1); assert.deepEqual(c.gap, { lead: true, by: 100, slot: 1, rank: 2 });
});
test('tied with the player ahead: by 0', () => { assert.deepEqual(buildRankCard(tot, mv, 2).gap, { lead: false, by: 0, slot: 1, rank: 2 }); });
test('behind: 100 points to slot 2', () => { assert.deepEqual(buildRankCard(tot, mv, 3).gap, { lead: false, by: 100, slot: 2, rank: 2 }); });
test('single player has no gap', () => { assert.equal(buildRankCard([50], [0], 0).gap, null); });
test('two leaders on equal totals: lead with by 0', () => { assert.deepEqual(buildRankCard([100, 100], [0, 0], 0).gap, { lead: true, by: 0, slot: 1, rank: 1 }); });
test('top3 is best first, at most 3, and move comes from mv', () => {
  const c = buildRankCard(tot, [0, 0, 2, -1], 3);
  assert.deepEqual(c.top3.map((x) => x.slot), [0, 1, 2]);
  assert.equal(c.move, -1); assert.equal(c.total, 4); assert.equal(c.myScore, 100);
});
test('[RF1] 4 players only: top3 has 3 entries; 2 players: 2 entries', () => {
  assert.equal(buildRankCard([5, 4], [0, 0], 1).top3.length, 2);
});
```

- [ ] **Step 2:** Run all three; FAIL. **Step 3:** Implement the three modules (pure; imports only types and `SCORE`). **Step 4:** PASS plus rules.

## Task 1.2: Groups and Sumingit draw [RF1]

**Files:** Create `lib/groups.ts`, `tests/groups.test.ts`. Spec §6, §7 "Sumingit draw".

**Interfaces:**
- Produces:
  ```ts
  export function groupCount(n: number): number;                          // max(2, round(n/5))
  export function assignGroups(slots: Slot[]): { grp: number[]; members: Slot[][] };   // grp[slot] = slot % G; members[g] ascending
  export function pickFairRound(rng: Rng): number;                        // 0, 1 or 2
  export function drawRound(a: { members: Slot[][]; fair: boolean; used: Slot[]; rng: Rng }):
    { sumingit: Array<Slot | -1>; order: Slot[][]; used: Slot[] };        // returns the NEW used list
  ```
- Consumes: `Rng`, `shuffle`, `pick`.

Behavior (D16): `order = shuffle(members)` per group. Fair round: `sumingit[g] = -1`, `used` unchanged. Otherwise candidates = members not in `used` (all members if none); pick one; if his index in `order` is `< 2` and the group has `>= 3` members, swap him with a random index in `[2, len-1]`. Append to `used`.

- [ ] **Step 1: Failing tests** `tests/groups.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupCount, assignGroups, pickFairRound, drawRound } from '../lib/groups';
import { mulberry32 } from '../lib/rng';

const slots = (n: number) => Array.from({ length: n }, (_, i) => i);

test('groupCount', () => {
  assert.equal(groupCount(10), 2); assert.equal(groupCount(12), 2); assert.equal(groupCount(13), 3);
  assert.equal(groupCount(60), 12); assert.equal(groupCount(6), 2); assert.equal(groupCount(7), 2);
});
test('[RF1] sizes are 4..6 for every N in 10..60 (D3)', () => {
  for (let n = 10; n <= 60; n++) {
    const { members } = assignGroups(slots(n));
    for (const m of members) assert.ok(m.length >= 4 && m.length <= 6, `N=${n} size=${m.length}`);
    assert.equal(members.flat().length, n);
  }
});
test('[RF1] sizes 3..5 for N 6..9 (MIN_PLAYERS lowered)', () => {
  for (let n = 6; n <= 9; n++) {
    for (const m of assignGroups(slots(n)).members) assert.ok(m.length >= 3 && m.length <= 5);
  }
});
test('group = slot % G', () => {
  const { grp } = assignGroups(slots(23)); const G = groupCount(23);
  grp.forEach((g, s) => assert.equal(g, s % G));
});
test('pickFairRound covers 0..2', () => {
  const rng = mulberry32(1); const seen = new Set<number>();
  for (let i = 0; i < 200; i++) seen.add(pickFairRound(rng));
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
});
test('fair round has no Sumingit and leaves used untouched', () => {
  const { members } = assignGroups(slots(20));
  const r = drawRound({ members, fair: true, used: [], rng: mulberry32(2) });
  assert.ok(r.sumingit.every((s) => s === -1)); assert.deepEqual(r.used, []);
});
test('[RF1] 800 draws: order is a permutation, Sumingit in group, index >= 2, no repeat across two rounds', () => {
  for (const n of [10, 11, 13, 14, 17, 22, 57, 60]) {
    for (let seed = 0; seed < 100; seed++) {
      const rng = mulberry32(seed * 7919 + n);
      const { members } = assignGroups(slots(n));
      const r1 = drawRound({ members, fair: false, used: [], rng });
      const r2 = drawRound({ members, fair: false, used: r1.used, rng });
      members.forEach((m, g) => {
        for (const r of [r1, r2]) {
          assert.deepEqual([...r.order[g]!].sort((a, b) => a - b), m);
          const s = r.sumingit[g]!; assert.ok(m.includes(s)); assert.ok(r.order[g]!.indexOf(s) >= 2);
        }
        assert.notEqual(r1.sumingit[g], r2.sumingit[g]);
      });
    }
  }
});
test('repeat only when no unused member is left', () => {
  const r = drawRound({ members: [[0, 1, 2]], fair: false, used: [0, 1, 2], rng: mulberry32(3) });
  assert.ok([0, 1, 2].includes(r.sumingit[0] as number));
});
test('drawRound does not mutate its inputs', () => {
  const members = assignGroups(slots(10)).members; const used = [3];
  const snap = JSON.stringify({ members, used });
  drawRound({ members, fair: false, used, rng: mulberry32(4) });
  assert.equal(JSON.stringify({ members, used }), snap);
});
```

- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus rules.

## Task 1.3: Puzzle generation and explanation [RF1]

**Files:** Create `lib/puzzle.ts`, `tests/puzzle.test.ts`. Spec §6 Phase 3; demo `genPuzzles`.

**Interfaces:**
- Produces:
  ```ts
  export function applyOps(names: Slot[], ops: Op[]): Slot[];
  export function genPuzzles(a: { group: Slot[]; outsiders: Slot[]; rng: Rng }): Puzzle[];   // length 3
  export function explainPuzzle(p: { names: Slot[]; ops: Op[]; ask: Ask; opts: Slot[][] }, nicks: string[], right: number): string;
  export function askText(ask: Ask): string;
  export function puzzleTimeline(ev: { t0: number; dur: number; wans: number }, opsLen: number):
    { watchEnd: number; stepMs: number; answerOpen: number; answerEnd: number };   // from payload fields only (D4, D13)
  ```
- Consumes: `Rng`, `shuffle`; `Puzzle`, `Op`, `Ask`, `Slot`; `T` (for the unscaled ratios).

Behavior (port the demo, generalized):
- `names = shuffle(group)` per puzzle.
- P1 `ask:'front'`, ops `[deq]`; right `[names[1]]`; distractors from `[names[0], names[2], names[4], names[3]]` (existing only) then outsiders; first 3 distinct.
- P2 `ask:'rear'`, ops `[deq, enq X, deq]`, `X` an outsider; right `[X]`; distractors from `[names[4], names[1], names[2], names[3], names[0]]` (existing, not X), then outsiders.
- P3 `ask:'order'`, ops `[deq, deq, enq X, enq Y, deq]`, `X`, `Y` distinct outsiders; `fin = applyOps(...)`. Distractor candidates in preference order (same length as `fin` first): `swapLast(fin)`, `[Y, X, ...fin.slice(0, fin.length-2)]`, `swapFirst(fin)`, `[...fin].reverse()`, then longer ones `[names[2], ...fin]`, `[names[1], ...fin]`, `[...fin, names[0]]`. Take the first 3 candidates that are distinct, not equal to `fin`, and contain no repeated slot.
- Options shuffled; `right` = index of the correct one; 4 options pairwise distinct.
- `puzzleTimeline`: `sp = wans / T.PUZ_ANSWER_MS`; `answerOpen = t0 + dur - wans`; `answerEnd = t0 + dur`; `watchEnd = t0 + sp * T.PUZ_WATCH_MS`; `stepMs = sp * T.PUZ_STEP_MS`.
- Explanations (demo wording, nicks by slot): P1 `'Si '+n0+' ang front kaya siya ang unang lumabas. Ang susunod na front ay si '+n1+'.'`; P2 `'Ang bagong dating ay pumapasok sa rear. Kaya si '+X+' ang huli.'`; P3 `'Tatlo ang tinawag mula sa front: '+n0+', '+n1+', '+n2+'. Pumasok sina '+X+' at '+Y+' sa rear, ayon sa pagdating nila. Ang natira ay '+list(fin)+'.'` (list joined with `', '`).

- [ ] **Step 1: Failing tests** `tests/puzzle.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { genPuzzles, applyOps, explainPuzzle, askText, puzzleTimeline } from '../lib/puzzle';
import { mulberry32 } from '../lib/rng';

const mk = (n: number) => Array.from({ length: n }, (_, i) => i);
const outs = [100, 101, 102, 103, 104, 105];

test('applyOps deq/enq', () => { assert.deepEqual(applyOps([1, 2, 3], [{ op: 'deq' }, { op: 'enq', x: 9 }]), [2, 3, 9]); });
test('[RF1] sizes 3..7 x 200 seeds: 4 distinct options, no repeated slot in an option, right is correct', () => {
  for (const n of [3, 4, 5, 6, 7]) {
    for (let seed = 0; seed < 200; seed++) {
      const ps = genPuzzles({ group: mk(n), outsiders: outs, rng: mulberry32(seed) });
      assert.equal(ps.length, 3);
      assert.deepEqual(ps.map((p) => p.ask), ['front', 'rear', 'order']);
      ps.forEach((p) => {
        assert.equal(p.opts.length, 4, `n=${n} seed=${seed}`);
        assert.equal(new Set(p.opts.map((o) => JSON.stringify(o))).size, 4, `dup n=${n} seed=${seed}`);
        p.opts.forEach((o) => assert.equal(new Set(o).size, o.length, `slot repeated inside an option n=${n} seed=${seed}`));
        assert.ok(p.right >= 0 && p.right < 4);
        const fin = applyOps(p.names, p.ops);
        const truth = p.ask === 'front' ? [fin[0]] : p.ask === 'rear' ? [fin[fin.length - 1]] : fin;
        assert.deepEqual(p.opts[p.right], truth, `n=${n} seed=${seed} ask=${p.ask}`);
        assert.deepEqual([...p.names].sort((a, b) => a - b), mk(n));
        const xs = p.ops.filter((o) => o.op === 'enq').map((o) => (o as { x: number }).x);
        xs.forEach((x) => assert.ok(outs.includes(x)));
        assert.equal(new Set(xs).size, xs.length);
      });
    }
  }
});
test('[RF1] n>=4: every P3 option has the same length as the answer (no eliminating by counting)', () => {
  for (const n of [4, 5, 6, 7]) {
    for (let seed = 0; seed < 100; seed++) {
      const p3 = genPuzzles({ group: mk(n), outsiders: outs, rng: mulberry32(seed) })[2]!;
      const len = p3.opts[p3.right]!.length;
      p3.opts.forEach((o) => assert.equal(o.length, len, `n=${n} seed=${seed}`));
    }
  }
});
test('P1 right is the second name; P2 right is the enqueued outsider', () => {
  const [p1, p2] = genPuzzles({ group: mk(5), outsiders: outs, rng: mulberry32(5) });
  assert.deepEqual(p1!.opts[p1!.right], [p1!.names[1]]);
  const x = (p2!.ops[1] as { op: 'enq'; x: number }).x;
  assert.deepEqual(p2!.opts[p2!.right], [x]);
});
test('ops shapes', () => {
  const [p1, p2, p3] = genPuzzles({ group: mk(5), outsiders: outs, rng: mulberry32(6) });
  assert.deepEqual(p1!.ops.map((o) => o.op), ['deq']);
  assert.deepEqual(p2!.ops.map((o) => o.op), ['deq', 'enq', 'deq']);
  assert.deepEqual(p3!.ops.map((o) => o.op), ['deq', 'deq', 'enq', 'enq', 'deq']);
});
test('explain uses nicks and the demo wording', () => {
  const nicks = Array.from({ length: 110 }, (_, i) => 'n' + i);
  const p = { names: [0, 1, 2, 3, 4], ops: [{ op: 'deq' as const }], ask: 'front' as const, opts: [[1], [0], [2], [4]] };
  assert.equal(explainPuzzle(p, nicks, 0), 'Si n0 ang front kaya siya ang unang lumabas. Ang susunod na front ay si n1.');
});
test('askText matches the demo questions', () => {
  assert.equal(askText('front'), 'Sino ang susunod na tatawagin?');
  assert.equal(askText('rear'), 'Sino ang huli sa pila ngayon?');
  assert.equal(askText('order'), 'Ano ang pila ngayon, mula front hanggang rear?');
});
test('deterministic per seed', () => {
  assert.deepEqual(genPuzzles({ group: mk(5), outsiders: outs, rng: mulberry32(9) }), genPuzzles({ group: mk(5), outsiders: outs, rng: mulberry32(9) }));
});
test('puzzleTimeline at speed 1 and 0.4 (D4, D13)', () => {
  const n = 3; const full = 2500 + 1700 * n + 15000;
  const a = puzzleTimeline({ t0: 1000, dur: full, wans: 15000 }, n);
  assert.deepEqual(a, { watchEnd: 3500, stepMs: 1700, answerOpen: 1000 + full - 15000, answerEnd: 1000 + full });
  const b = puzzleTimeline({ t0: 1000, dur: full * 0.4, wans: 6000 }, n);
  assert.equal(b.watchEnd, 1000 + 1000); assert.equal(b.stepMs, 680);
  assert.equal(b.answerOpen, 1000 + full * 0.4 - 6000);
});
```

- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus rules.

## Task 1.4: Pacing queue with event budget [RF5]

**Files:** Create `lib/send.ts`, `tests/send.test.ts`. Spec §4 pacing rules; D21, D43.

**Interfaces:**
- Produces:
  ```ts
  export function costOf(kind: 'room' | 'group' | 'priv', a: Audience, g?: number): number;   // room = 1+players, group = 1+groupSizes[g], priv = 2; default audience when unset: 60 players, 12 groups of 5
  export class SendQueue implements HostSender { constructor(raw: RawHostTransport, clock: Clock); /* HostSender methods */ }
  ```
- Consumes: `Clock`, `HostSender`, `RawHostTransport`, `Payload`, `Audience`; `PACE`; `FakeClock` (tests).

Behavior: one FIFO loop for all sends. Before a send of kind K it waits until **all** hold: (a) `now >= lastAnySend + (priv? PRIVATE_GAP_MS : group? GROUP_GAP_MS : PRIVATE_GAP_MS)`; (b) for `room`, `now >= lastRoomSend + ROOM_GAP_MS`; (c) the sum of `costOf` of sends in the last 1000 ms plus this send's cost is `<= BUDGET_EVENTS_PER_S` (sleep until the oldest entry ages out, then re-check). Evaluate the payload factory once, right before the first raw attempt (cache the value for retries). On a raw throw: retry up to `SEND_RETRIES` times with `SEND_RETRY_MS` sleeps; then **reject** that call's promise and continue with the next send. Each successful call resolves with the server-ms of the actual send. `idle()` resolves when empty.

- [ ] **Step 1: Failing tests** `tests/send.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { SendQueue, costOf } from '../lib/send';
import { FakeClock } from './fakes/fake-clock';
import { PACE } from '../lib/protocol';
import type { RawHostTransport, Audience } from '../lib/contracts';

const AUD: Audience = { players: 60, groupSizes: Array(12).fill(5) };
type Entry = { kind: 'room' | 'group' | 'priv'; ev: string; at: number; payload: unknown };

function setup(failRoom = 0) {
  const clock = new FakeClock(1_000_000);
  const log: Entry[] = []; const attempts = { room: 0 };
  let failures = failRoom;
  const raw: RawHostTransport = {
    room: async (ev, payload) => { attempts.room++; if (failures-- > 0) throw new Error('x'); log.push({ kind: 'room', ev, at: clock.now(), payload }); },
    group: async (_g, ev, payload) => { log.push({ kind: 'group', ev, at: clock.now(), payload }); },
    priv: async (_pid, ev, payload) => { log.push({ kind: 'priv', ev, at: clock.now(), payload }); },
  };
  const q = new SendQueue(raw, clock); q.setAudience(AUD);
  return { clock, log, q, attempts };
}
const cost = (l: Entry) => costOf(l.kind, AUD, 0);
function maxWindow(log: Entry[]) {
  let m = 0;
  for (const l of log) m = Math.max(m, log.filter((x) => x.at >= l.at && x.at < l.at + 1000).reduce((s, x) => s + cost(x), 0));
  return m;
}

test('costOf', () => { assert.equal(costOf('room', AUD), 61); assert.equal(costOf('group', AUD, 3), 6); assert.equal(costOf('priv', AUD), 2); });
test('privates are at least 25 ms apart', async () => {
  const { clock, log, q } = setup();
  for (let i = 0; i < 5; i++) void q.priv('p' + i, 'role', { r: 0, role: 'I' });
  await clock.advance(2000);
  assert.equal(log.length, 5);
  for (let i = 1; i < log.length; i++) assert.ok(log[i]!.at - log[i - 1]!.at >= PACE.PRIVATE_GAP_MS);
});
test('60 privates take at least 59 x 25 ms', async () => {
  const { clock, log, q } = setup();
  for (let i = 0; i < 60; i++) void q.priv('p' + i, 'role', { r: 0, role: 'I' });
  await clock.advance(10_000);
  assert.equal(log.length, 60);
  assert.ok(log[59]!.at - log[0]!.at >= 59 * PACE.PRIVATE_GAP_MS);
});
test('two room messages are at least 1200 ms apart even with a private between', async () => {
  const { clock, log, q } = setup();
  void q.room('start', { nicks: [], grp: [] });
  void q.priv('a', 'role', { r: 0, role: 'I' });
  void q.room('round_start', { r: 0, t0: 0, wr: 1, wa: 1, wm: 1, wc: 1 });
  await clock.advance(10_000);
  const rooms = log.filter((l) => l.kind === 'room');
  assert.equal(rooms.length, 2);
  assert.ok(rooms[1]!.at - rooms[0]!.at >= PACE.ROOM_GAP_MS);
});
test('[RF5] round start: 60 privates, room, 12 groups stay within the 90 budget; FIFO order holds', async () => {
  const { clock, log, q } = setup();
  for (let i = 0; i < 60; i++) void q.priv('p' + i, 'role', { r: 0, role: 'I' });
  void q.room('round_start', { r: 0, t0: 0, wr: 1, wa: 1, wm: 1, wc: 1 });
  for (let g = 0; g < 12; g++) void q.group(g, 'order', { r: 0, order: [] });
  await clock.advance(30_000);
  assert.equal(log.length, 73);
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
  const room = log.findIndex((l) => l.kind === 'room');
  assert.ok(log.slice(0, room).every((l) => l.kind === 'priv'));
  assert.ok(log.slice(room + 1).every((l) => l.kind === 'group'));
  assert.ok(log[72]!.at - log[room]!.at <= 2500);
});
test('[RF5] lobby close: 60 you privates then start stays within budget', async () => {
  const { clock, log, q } = setup();
  for (let i = 0; i < 60; i++) void q.priv('p' + i, 'you', { slot: i, g: i % 12 });
  void q.room('start', { nicks: [], grp: [] });
  await clock.advance(30_000);
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
  assert.equal(log[log.length - 1]!.kind, 'room');
});
test('[RF5] puzzle start: room then 12 puzzle group messages stay within budget', async () => {
  const { clock, log, q } = setup();
  void q.room('puzzle_start', { p: 0, t0: 0, dur: 1, wans: 1 });
  for (let g = 0; g < 12; g++) void q.group(g, 'puzzle', { p: 0, names: [], ops: [], ask: 'front', opts: [] });
  await clock.advance(30_000);
  assert.equal(log.length, 13);
  assert.ok(maxWindow(log) <= PACE.BUDGET_EVENTS_PER_S, `window ${maxWindow(log)}`);
});
test('group messages are at least 25 ms apart', async () => {
  const { clock, log, q } = setup();
  for (let g = 0; g < 12; g++) void q.group(g, 'order', { r: 0, order: [] });
  await clock.advance(5000);
  for (let i = 1; i < log.length; i++) assert.ok(log[i]!.at - log[i - 1]!.at >= PACE.GROUP_GAP_MS);
});
test('payload factory runs once, at send time, and the promise resolves with the send time', async () => {
  const { clock, q } = setup();
  void q.room('start', { nicks: [], grp: [] });
  let calls = 0; let seen = 0;
  const p = q.room('round_start', () => { calls++; seen = clock.now(); return { r: 0, t0: clock.now(), wr: 1, wa: 1, wm: 1, wc: 1 }; });
  await clock.advance(10_000);
  const at = await p;
  assert.equal(calls, 1); assert.equal(at, seen); assert.ok(at >= 1_000_000 + PACE.ROOM_GAP_MS);
});
test('a send that fails every attempt rejects after SEND_RETRIES retries and the queue continues (D43)', async () => {
  const { clock, log, q, attempts } = setup(PACE.SEND_RETRIES + 1);
  const p = q.room('start', { nicks: [], grp: [] });
  let rejected = false; p.catch(() => { rejected = true; });
  void q.priv('a', 'role', { r: 0, role: 'I' });
  await clock.advance(10_000);
  assert.equal(rejected, true); assert.equal(attempts.room, PACE.SEND_RETRIES + 1);
  assert.ok(log.some((l) => l.kind === 'priv'));
  assert.ok(!log.some((l) => l.kind === 'room'));
});
test('a send that succeeds on the last retry resolves and is logged once', async () => {
  const { clock, log, q, attempts } = setup(PACE.SEND_RETRIES);
  const p = q.room('start', { nicks: [], grp: [] });
  await clock.advance(10_000);
  await p;
  assert.equal(attempts.room, PACE.SEND_RETRIES + 1);
  assert.equal(log.filter((l) => l.kind === 'room').length, 1);
});
test('idle resolves when the queue is empty', async () => {
  const { clock, q } = setup();
  void q.priv('a', 'role', { r: 0, role: 'I' });
  let done = false; void q.idle().then(() => { done = true; });
  await clock.advance(1000);
  assert.equal(done, true);
});
```

- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus rules. Report `maxWindow` for the three burst tests.

## Task 1.5: Real clock, Supabase client, backend, realtime adapters

**Files:** Create `lib/clock.ts`, `lib/supabase.ts`, `lib/backend.ts`, `lib/realtime.ts`, `scripts/probe-realtime.mjs`, `tests/backend.test.ts`. Spec §2, §3, §4 (Channels), §11; D34.

**Interfaces:**
- Produces:
  ```ts
  // lib/clock.ts
  export function speedFor(pathname: string, search: string): number;      // SPEED_FAST only when pathname is '/host' and search has fast=1; else 1 (D4)
  export class RealClock implements Clock { constructor(offset: number, speed?: number); static async measure(backend: Backend, speed?: number): Promise<RealClock>; /* 3 serverNow() calls, keep the offset of the fastest reply */ }
  // lib/supabase.ts
  export function getSupabase(): SupabaseClient;                           // singleton from NEXT_PUBLIC_*; throws a clear Error if missing; called ONLY from effects and handlers, never during render
  // lib/backend.ts
  export function createBackend(client?: SupabaseClient): Backend;
  // lib/realtime.ts
  export function createHostTransport(client: SupabaseClient, code: string): RawHostTransport & { close(): void };
  export function createPlayerTransport(client: SupabaseClient): PlayerTransport;
  ```
- Consumes: `Clock`, `Backend`, `BackendError`, `RawHostTransport`, `PlayerTransport`; `roomCh`, `grpCh`, `pCh`.

Behavior and verification rules:
- Before writing Realtime code, **read** `node_modules/@supabase/realtime-js/dist/**/RealtimeChannel.d.ts` and `node_modules/@supabase/supabase-js/dist/**` typings. Report exact signatures of `channel`, `subscribe`, `send`, and `httpSend` (if present) with file paths and line numbers. Never guess.
- Look up (web search if you have it) the Supabase Realtime REST broadcast rate limit and log the finding; if it is below 45 requests per second, make privates go over WebSocket via a `PRIVATE_VIA` constant and say so in DEVIATIONS (queue costs already count a private as 2).
- RPC names and argument keys are exactly those of `supabase/schema.sql` (`p_code`, `p_pid`, `p_nick`, `p_kind`, `p_payload`, `p_key`, `p_after`, `p_snap`). `createRoom` maps the JSON keys `code` and `host_key` to `{ code, hostKey }`. `hostPull` converts (`now`, `players`, `actions[{id,pid,kind,payload,t}]`) into `PullResult` with `created_at = t`. `joinRoom` uppercases the code. RPC error messages containing `no_room|closed|full|bad_nick|dup_nick|no_player|bad_kind|too_big|bad_key` become `BackendError(code)`; anything else `BackendError('network')`.
- Host transport (D34): send-only, subscribes to nothing. `room` publishes on `room-{code}` by WebSocket (subscribe that one channel for sending only, `broadcast.self=false`); `group` and `priv` use the REST path (`httpSend` if present in the installed version, else `send` on an unsubscribed channel). Record the choice.
- Player transport: `joinRoom`/`joinPrivate`/`joinGroup` each wait a random `0..JOIN_JITTER_MS` (derive from `crypto.getRandomValues`; `Math.random` is forbidden in this file) then subscribe; resolve on SUBSCRIBED, reject on `CHANNEL_ERROR`/`TIMED_OUT`. `sendChat` is a client broadcast on `grp-{code}-{g}` (`event:'chat'`). `onStatus('down')` when any channel reports `CLOSED`/`CHANNEL_ERROR`; `'ok'` when all SUBSCRIBED.
- `scripts/probe-realtime.mjs`: reads env, two clients, one subscribes to `room-PROBE`, the other broadcasts, then probes the private REST path; prints PASS/FAIL. Without env it prints how to run and exits 0. User-run (gate G1).

- [ ] **Step 1:** Write `tests/backend.test.ts` with a fake `SupabaseClient` (`rpc()` returning canned `{data, error}`): each RPC name and arg keys, error-to-code mapping, `createRoom` key mapping, `hostPull` conversion, code uppercasing, `speedFor` (`'/host','?fast=1'` => 0.4; `'/ABCD','?fast=1'` => 1; `'/host',''` => 1).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS; `npm run tsc:files -- lib/clock.ts lib/supabase.ts lib/backend.ts lib/realtime.ts tests/backend.test.ts`; rules.

## Task 1.6: Test fakes (backend, network, recorder) [RF4, RF5]

**Files:** Create `tests/fakes/fake-backend.ts`, `tests/fakes/fake-network.ts`, `tests/fakes/recorder.ts`, `tests/fakes.test.ts`. Spec §3, §4, §11.

**Interfaces:**
- Produces:
  ```ts
  export interface FakeBackendOptions { commitDelayMs?: (id: number) => number }   // rows become visible to hostPull only after this delay (simulates out-of-order commit, D37)
  export class FakeBackend implements Backend {
    constructor(clock: Clock, opts?: FakeBackendOptions);
    // faithful in-memory port of supabase/schema.sql: create_room (4-letter codes from ABCDEFGHJKLMNPQRSTUVWXYZ), join_room (idempotent per pid even when closed; 'closed'; 'full' at 60; 'dup_nick' case-insensitive; nick trimmed and left(16); 'bad_nick' if empty),
    // submit_action (no_player, bad_kind, too_big > 400 chars), close_lobby/host_pull/host_save/host_load check hostKey ('bad_key'); ids strictly increasing; created_at = clock.now() at submit.
  }
  export type NetEvent = { at: number; kind: 'send' | 'deliver'; channel: string; event: string; to?: string; payload: unknown };
  export type NetHandler = (event: string, payload: unknown) => void;
  export class FakeNetwork {
    constructor(clock: Clock);
    hostTransport(): RawHostTransport;                  // room is delivered to room subscribers; group/priv likewise; the host itself never receives
    playerTransport(listenerId?: string): PlayerTransport;   // immediate joins; delivers only to subscribed channels; broadcast self=false
    subscribe(listenerId: string, channel: string, cb: NetHandler): void;
    dropNext(listenerId: string, event: string, count?: number): void;   // drop the next `count` deliveries of `event` to one listener (lost broadcast, [RF2])
    events: NetEvent[];
    peakPerSecond(): number;                            // max over any sliding window [t, t+1000) of sends + deliveries
  }
  export class Recorder {
    constructor(net: FakeNetwork);
    before(eventName: string): NetEvent[];              // all events strictly before the first event named eventName
    forChannel(prefix: string): NetEvent[];
    payloadsOf(event: string): unknown[];
  }
  ```
- Consumes: `Backend`, `Clock`, `RawHostTransport`, `PlayerTransport`, `BackendError`.

- [ ] **Step 1: Failing tests** `tests/fakes.test.ts` (use `FakeClock`): 60 joins ok and the 61st throws `full`; `closed` after `closeLobby`; `dup_nick` case-insensitive; same pid rejoin returns the same slot even when closed; `hostPull(after)` returns only newer rows in id order; wrong key throws `bad_key`; **[RF4]** with `commitDelayMs: id => id === 1 ? 2000 : 0`, row 2 is returned first and row 1 appears in a later `hostPull(after = 0)` once 2000 ms elapsed; a broadcast on `grp-X-0` reaches only subscribers of that channel and never the sender; `peakPerSecond` counts 1 send + 4 deliveries as 5; `dropNext` drops exactly the requested deliveries.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus rules.

## Task 1.7: CSS port, layout, fonts

**Files:** Create `app/globals.css`, `components/player/player.css`, `components/host/host.css`, `app/layout.tsx` (overwrites scaffold), `tests/css.test.ts`. Demo CSS lines 6 to 221 of `reference/pila-demo.html`.

**Interfaces:** Produces the demo's class names exactly (`.chip`, `.chips`, `.lane`, `.end`, `.pslot`, `.plabels`, `.ticket`, `.mini`, `.opts`, `.opt`, `kbd`, `.result`, `.rkcard`, `.rkb`, `.gt`, `.chat*`, `.podium`, `.pod`, `.banner`, `.timer`, `.feed`, `.gcard`, `.glanes`, `.fifo`, `.ba`, `.rule`, `.acc`, `.tag`, `.code`, `.count`, `.lbl`, `.rhead`, `.closing`, `.msg`, `.btn`, `.field`, `.hint`, `.eyebrow`, `.pbar`, `.pmain`, `.pscreen`, `.cm`, `.pstory`, `.story`, `.keyhint`, `.mv`).

Behavior:
- Tokens (`:root`, dark-mode media query, `[data-theme]` blocks) copied verbatim into `globals.css`. Keep `prefers-reduced-motion`.
- Fonts via `next/font/google`: Bricolage Grotesque (600, 800), Figtree (400, 600, 700), DM Mono (400, 500) as CSS variables mapped to `--f-display`, `--f-body`, `--f-mono` with the demo's fallbacks.
- Port only classes real screens use. **Do not port** demo-shell classes: `.phases`, `.phase`, `.stage`, `.col`, `.explain`, `.concepts`, `.cgrid`, `.cc`, `.cols`, `.seg`, `.device`, `.dbar`, `.top`, `.lede`, `.ctl`. The host controls bar gets `.hctl` in `host.css`.
- Player styles in `player.css`, host styles in `host.css` scoped under `.host`, shared tokens/primitives in `globals.css`. Player layout: single column, full viewport height, `pscreen` fills the screen (no phone frame), `.pmain` scrolls, chat docks at the bottom, safe-area padding preserved. Include `.kbd` hidden on small screens like the demo's `.phone .keyhint`.
- Host (D20): every `font-size` / `font` shorthand under `.host` is **>= 18px, expressed in px or rem only**.
- `app/layout.tsx`: `<html lang="tl">`, title `Pila`, viewport via Next's `viewport` export, imports `globals.css`, applies font variables on `<body>`.

- [ ] **Step 1: Failing test** `tests/css.test.ts`: reads the three CSS files; asserts (a) every selector in a `REQUIRED_SELECTORS` list appears; (b) none of the do-not-port classes appears; (c) every `font-size`/`font` size under `.host` is a plain `px`/`rem` value `>= 18px` (reject `em`, `%`, `vw`, `clamp(`, `var(`); (d) tokens `--accent`, `--gold`, `--screen`, `--f-display` exist.
- [ ] **Step 2:** FAIL. **Step 3:** Port. **Step 4:** PASS; `node scripts/check-host-fonts.mjs` exits 0.

## Task 1.8: Copy module and parity test

**Files:** Create `lib/copy.ts`, `tests/copy-parity.test.ts`, `docs/NEW_COPY.md`. Demo ranges: 263 to 280, 300 to 320, 408 to 414, 428 to 486, 531 to 731, 780.

**Interfaces:** Pure functions and constants. Every string literal is either in `DEMO_STRINGS` (must occur verbatim in `reference/pila-demo.html`) or in `NEW_STRINGS`.
  ```ts
  export const DEMO_STRINGS: readonly string[];
  export const NEW_STRINGS: Readonly<Record<string, string>>;      // join errors, dup nick, sync button, root page, reminders, "Sarado na ang lobby"
  export const STEP_TAG: { role: string; tandaan: (n: number) => string; galaw: string; accuse: string; result: string; watch: string; answer: string };   // 'Hanapin ang Sumingit', 'Tandaan ang pila · n', 'Galaw ng Sumingit', 'Usapan at sagot', 'Resulta', 'Panoorin ang pila', 'Sagutin ito'
  export function roleCard(role: 'I' | 'S', mates: string[]): { kicker: string; title: string; body: string; mates: string };   // includes 'Kagrupo mo: …'
  export function galawText(a: { role: 'I' | 'S'; done: 'cut' | 'bluff' | null }): { heading?: string; note: string };   // 'Nakasingit ka!' / 'Nag-bluff ka' + 'Hintayin kung mahuhuli ka.' / 'Walang gagalaw sa pila. Hintayin ang usapan.'; inspector 'Panoorin ang pila'
  export function accuseText(a: { role: 'I' | 'S'; answered: boolean; answeredCount: number; of: number }): { heading?: string; hint: string };
  export function roundTitle(a: { insp: boolean; right: boolean; answered: boolean; cut: boolean; wrong: number }): string;
  export function resultLog(a: { insp: boolean; d: number; fooled?: number }): string;
  export function resultReveal(a: { fair: boolean; cut: boolean; iAmSumingit: boolean; sumingitName: string; right: number; of: number }): string[];   // 'Ang Sumingit ay si X' / 'Ikaw ang Sumingit' / 'Patas na round. Walang Sumingit', 'Tama: n / N.', 'Walang gumalaw sa pila…', 'Nag-bluff si X.'
  export function ruleLine(cut: boolean): string;
  export function fifoLines(a: { cut: boolean; cutterName: string; frontName: string }): string[];   // complete list at once (D18)
  export function rankGapText(c: { lead: boolean; by: number; name: string; rank?: number }): string;
  export function moveLabel(mv: number): string;                   // '▲ n' / '▼ n' / 'walang galaw'
  export function pzResultTitle(a: { ok: boolean; none: boolean }): string;
  export function chatQuick(a: { phase: 'round' | 'puzzle'; mates: string[] }): string[];
  export function chatHeaderPreview(a: { hostOn: boolean; live: boolean; last?: { n: string; t: string } }): string;   // 'Pinatay ng host' / 'Bukas na. Mag-usap kayo' / 'Sarado muna. Bubukas sa usapan'
  export const SYS: { round: (n: number, group: string) => string; chatOpen: string; puzzle: (n: number) => string; hostOn: string; hostOff: string };   // D42
  export function joinErrorCard(code: 'full' | 'closed' | 'dup_nick' | 'no_room' | 'bad_nick' | 'network'): { title: string; body?: string; hint?: string };   // 'full' => 'Puno na!' + '60 / 60 na ang pila.' + overflow hint (demo 686)
  export function hostFeed(step: string): string;                  // host feed lines
  export function roundBannerText(a: { fair: boolean; group: string; sumingit: string; cut: boolean; right: number; of: number }): { title: string; body: string; good: boolean };
  export const PUZZLE_BANNER: { title: string; body: string };    // 'Tapos na ang puzzle' / 'Tingnan ang bagong ranking ng mga player sa ibaba.'
  export const FINAL: { host: string[]; player: (top3: boolean) => string[] };   // host: the three spec closing lines (demo 677, 'ninyo'); player: demo 731 ('nilaro mo')
  ```

- [ ] **Step 1: Failing test** `tests/copy-parity.test.ts`: read `reference/pila-demo.html`; for each `DEMO_STRINGS` entry assert `html.includes(entry)`; assert `NEW_STRINGS` values are not demo strings; assert `FINAL.host` equals the three spec lines (`Lahat ng nilaro ninyo kanina ay tinatawag na queue.`, `Ang Sumingit ay ang paglabag sa FIFO. Kaya ang queue ay may dalawang pinto lang: rear para sa pasok, front para sa labas.`, `Pagkatapos nito, pumunta sa slide 2.`) and `FINAL.player` contains the demo-731 wording; table tests for `roundTitle` (demo 717), `rankGapText` (demo 412), `moveLabel` (demo 410), `galawText`, `resultReveal` (demo 718), `roundBannerText` (demo 584).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; export all `NEW_STRINGS` into `docs/NEW_COPY.md` (key, text, where used). **Step 4:** PASS plus rules.

## Tasks 1.9 to 1.14: Art slicing (one task per sheet; independent of everything else)

**Files (each):** Create under `public/assets/<folder>/` and `reference/sheets/manifest-<n>.json`, plus the script `.tmp-tools/slice-<n>.mjs`. **Do not install anything.** `sharp` is already installed at the repo root: import it from `../node_modules/sharp/lib/index.js` (or via `createRequire` from the repo root). There is no Python.

Common procedure (mandatory):
1. **View** the sheet (`reference/sheets/sheet-<n>-*.png`, about 1122 x 1402, transparent background).
2. Derive a bounding box per target sprite (alpha threshold, connected components merged by hand; glows and sparkles belong to their sprite). Write `manifest-<n>.json` as an array of `{name, folder, x, y, w, h}`.
3. Crop with `sharp`, trim transparent padding, resize so the longest side is <= the limit below (no upscaling), export **WebP** (quality 88, alpha preserved) to `public/assets/<folder>/<name>.webp`.
4. **View every output file.** Redo any crop that includes part of a neighbor, cuts a sprite, or shows unintended baked text.
5. Report size (KB) per file and the total; the sheet's total must be <= 1.2 MB.
6. Never invent or redraw art. Report any missing target.

Do **not** slice sprites with placeholder English text baked in (for example "Player01", "01:30", "GROUP 1", "Points 120") unless listed below.

| Task | Sheet | Folder | Max side | Targets (kebab-case) |
| --- | --- | --- | --- | --- |
| 1.9 | sheet-1-characters | `characters/` | 640 | `char-1`..`char-8` (full body; top row left to right, then middle row), `avatar-1`..`avatar-6` (round avatars, bottom row, left to right, max 256) |
| 1.10 | sheet-2-props | `props/` | 512 | `ticket-1`..`ticket-5`, `ticket-blank-red`, `ticket-blank-blue`, `ticket-blank-yellow`, `ticket-blank-green`, `sign-front`, `sign-rear`, `rope-barrier`, `rope-hazard`, `sign-queue-here`, `evidence-a`..`evidence-e`, `stamp-suspect`, `stamp-approved`, `lanyard`, `notebook`, `clipboard`, `pencil`, `classlist`, `corkboard`, `mark-exclaim`, `mark-question`, `mark-interrobang`, `magnifier` |
| 1.11 | sheet-3-badges-icons | `badges/`, `icons/` | 512 (badges), 160 (icons) | badges: `role-sumingit`, `role-imbestigador`, `role-walang-sumingit`, `role-top-imbestigador`, `role-maling-hinala`; icons: `icon-magnifier`, `icon-group-arrow`, `icon-front`, `icon-rear`, `icon-ticket-group`, `icon-stopwatch`, `icon-chat`, `icon-warning`, `icon-star`, `icon-trophy`, `icon-podium`, `icon-fingerprint`, `icon-notebook`, `icon-eye`, `icon-spy`, `icon-check`, `icon-cross`, `icon-info` |
| 1.12 | sheet-4-ui-kit | `ui/` | 160 | text-free only: `badge-crown`, `badge-shield`, `badge-star`, `badge-empty`, `badge-alert`; report the rest as unused (baked placeholder text) |
| 1.13 | sheet-5-backdrops | `backdrops/` | 960 wide | `bg-lobby`, `bg-lineup`, `bg-accusation`, `bg-results`, `bg-clues`, `bg-mobile`; crop each panel **below** its caption strip (captions must not appear) and exclude the panel frame |
| 1.14 | sheet-6-rank-scoring | `rank/` | 512 | `podium-scene`, `crown-1`..`crown-3`, `medal-1`..`medal-3`, `rank-up`, `rank-down`, `burst-plus100`, `burst-minus50`, `burst-plus10`, `star`, `spotlight-gold`, `spotlight-blue`, `spotlight-red`, `banner-success`, `banner-wrong-guess`, `banner-no-cut`, `banner-solved-case`, `banner-best-sumingit` |

- [ ] **Step A (each):** Run the procedure. **Step B:** `ls -l public/assets/<folder>`; every target exists or is reported missing. **Step C (orchestrator):** open at least 5 outputs per sheet, including the 2 largest, before accepting.

## Task 1.15: Player state, reducer, screen mapping [RF2]

**Files:** Create `lib/player-state.ts`, `tests/player-state.test.ts`. Spec §4, §8 (Player), §9; D4, D22, D42.

**Interfaces:**
- Produces:
  ```ts
  export type PlayerAction =
    | { type: 'joined'; slot: Slot }
    | { type: 'joinError'; code: NonNullable<PlayerState['joinError']> }
    | { type: 'event'; event: string; payload: unknown; now: number }
    | { type: 'answered' } | { type: 'chatSent'; slot: Slot; text: string; now: number }
    | { type: 'conn'; status: 'ok' | 'down' } | { type: 'offset'; ms: number } | { type: 'hostChat'; on: boolean };
  export function initialPlayer(code: string, pid: string, nick: string): PlayerState;
  export function playerReducer(s: PlayerState, a: PlayerAction): PlayerState;      // pure; never mutates; never throws on bad payloads
  export function stepAt(s: PlayerState, serverNow: number): string;                // 'role'|'memorize'|'galaw'|'accuse'|'result'|'watch'|'answer'|'final'|'wait'|'join'
  export type Screen = 'join' | 'closed' | 'full' | 'wait' | 'role' | 'tandaan' | 'galaw' | 'accuse' | 'result' | 'pwatch' | 'panswer' | 'presult' | 'final';
  export function screenFor(s: PlayerState, serverNow: number): Screen;
  export function chatWindow(s: PlayerState, serverNow: number): { open: boolean; openAt: number; closesAt: number };   // window times from payload fields; input closes CHAT_CLOSE_LEAD_MS before closesAt
  ```
- Consumes: `PlayerState`, protocol event types; `puzzleTimeline` (1.3); `T`, `PACE`.

Behavior:
- Event rules: `start` stores `nicks`, `grp`, and if `slot` is known sets `g = grp[slot]` (recovers a missed `you`); `you` sets `slot`, `g`; `role` stores role; `round_start` sets `phase='round'`, `step='role'`, `r`, `t0`, `wr/wa/wm/wc`, `answered=false`, clears `roundResult` and any `line` or `order` that belongs to an **older** round (keeps `order` when `orderR === r`, rule 6); `order` stores `order` and `orderR` only if it is not older than the current data; `line` stores `{order, at, r}`; `accuse_open` sets `step='accuse'`, `t0`, `dur`, adds the sys line `Bukas ang chat. 15 segundo.`; `result` sets `step='result'`, `roundResult`, `tot`, `rk`, `mv`, `myScore`, `myRank`, `move`; `puzzle_start` sets `phase='puzzle'`, `p`, `t0`, `dur`, `wans`, `answered=false`, clears puzzle results and the round `line`; `puzzle` stores payload; `puzzle_result`; `chat_toggle` sets `chatOn` and adds the sys line `Binuksan ng host ang chat.` / `Pinatay ng host ang chat.`; `chat` appends `{slot,text}` (cap 60) and sets `lastChatGroup = now`; `chatSent` appends and sets `lastChatSelf = lastChatGroup = now`; `final` sets `phase='final'`, `podium`, `tot`, `rk`; `sync` replaces `phase`, `step`, `r`, `p`, `t0`, `dur`, role, order (with `orderR = r`), line, puzzle, result, `tot`, `rk`, `mv`, `chatOn`, `answered`, `nicks`, `grp`, `g`, and the five window fields; unknown events and malformed payloads (`null`, `{}`, wrong types) leave state unchanged.
- `stepAt` uses only payload fields (D4): round: `role` until `t0+wr`, `memorize` until `+wa`, `galaw` until an `accuse_open` arrives (state `step` then wins); puzzle: `watch` until `t0+dur-wans`, `answer` afterwards until `puzzle_result` arrives. Event-driven steps (`accuse`, `result`) are never overridden by time.
- `chatWindow`: round: open when `step==='accuse'`, `openAt = t0`, closes at `t0+dur`; puzzle: `openAt = t0+dur-wans`, closes at `t0+dur`. Phase `join|wait|final` never open.

- [ ] **Step 1: Failing tests** `tests/player-state.test.ts`: table-driven reducer tests for every event above; **[RF2]** `sync` restores a mid-round state; `start` without a prior `you` yields `g`; `order` arriving **before** `round_start` for the same `r` survives it, an `order` for round 0 does not survive `round_start` for round 1; a missed `accuse_open` followed by `result` still shows result; stale `result` with `r` different from current ignored; `stepAt` boundaries at speed 1 (`wr:3500, wa:4000`) and at speed 0.4 (`wr:1400, wa:1600`); puzzle `watch` to `answer` at `t0+dur-wans`; `screenFor` for every phase and step (13 screens); malformed payloads do not throw nor change state; reducer is pure (deep-frozen input in tests); `chat` cap 60; `answered` resets on `round_start` and `puzzle_start`; `chatWindow` times for round and puzzle at both speeds.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus rules.

## Task 1.16: Chat rules [RF5]

**Files:** Create `lib/chat-rules.ts`, `tests/chat-rules.test.ts`. Demo `sendChat`; D1.

**Interfaces:**
- Produces:
  ```ts
  export function canSend(a: { live: boolean; hostOn: boolean; text: string; now: number; lastSelf: number; lastGroup: number; openAt: number; closesAt: number; g: number }): { ok: boolean; text: string; reason?: 'closed' | 'off' | 'empty' | 'self' | 'group' | 'lead' };
  export function simulateChat(a: { groupSizes: number[]; windowMs: number; seed: number }): number;   // max events in any 1 s window for saturated chat using the real rules, cost = members per message (exported for the sim)
  ```
- Consumes: `PACE`.

Behavior: `ok` only when `live && hostOn`, trimmed text non-empty (cap `CHAT_MAX`), `now - lastSelf >= CHAT_COOLDOWN_MS`, `now - effLastGroup >= CHAT_GROUP_GAP_MS` where `effLastGroup = max(lastGroup, openAt - CHAT_GROUP_GAP_MS + (g % 12) * CHAT_GROUP_STAGGER_MS)` (the stagger of D1), and `now < closesAt - CHAT_CLOSE_LEAD_MS`. `simulateChat` lets every player of every group send as soon as the rules allow, with a few ms of random observation latency (seeded), and returns the peak events per 1 s window.

- [ ] **Step 1: Failing tests** `tests/chat-rules.test.ts`: each rejection reason; trim and cap at 80; accepts at exactly the cooldown and at exactly the group gap; group `g=3` cannot send before `openAt + 750 ms` when no message was seen; rejects within the last 1500 ms of the window; **[RF5]** `simulateChat` for 12 groups of 5 and 12 groups of 6 (60 players) over a 15 s window, 20 seeds each, has a peak `<= 30` events in any 1 s window (so one room broadcast of 61 stays under 100), and a variant **without** the stagger exceeds 55 (proves the stagger is what bounds it).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus rules. Report the two peaks.

## Task 1.17: Player primitives (LineView, RankCard, BeforeAfter, TimerBar)

**Files:** Create `components/player/LineView.tsx`, `RankCard.tsx`, `BeforeAfter.tsx`, `TimerBar.tsx`. Demo `LineView`, `rankCardHTML`, `baHTML`, `runBar`.

**Interfaces:**
- Produces:
  ```ts
  LineView({ order: Slot[]; nicks: string[]; meSlot?: Slot; flagSlot?: Slot; selectedSlot?: Slot; tickets?: Record<Slot, number>; onPick?: (slot: Slot) => void }): JSX.Element
  RankCard({ label: string; data: RankCardData; nicks: string[] }): JSX.Element
  BeforeAfter({ before: Slot[]; after: Slot[]; nicks: string[]; flagSlot?: Slot }): JSX.Element
  TimerBar({ t0: number; dur: number; now: () => number }): JSX.Element
  ```
- Consumes: `RankCardData`, `buildRankCard` (1.1); `rankGapText`, `moveLabel`, `STEP_TAG` (1.8); CSS classes (1.7).

Behavior (demo): `LineView` renders FRONT/REAR labels row, chips with the number shown as `#ticket` when `tickets` has the slot (D41) else the position, `me`/`flag`/`sel` classes, `in`/`leave`/`jump` animation classes (jump when a slot's index changes between renders). `RankCard`: `Ranking pagkatapos ng <label>`, `#rank`, move label (`moveLabel`), `sa N players · pts`, gap sentence (`rankGapText`), top 3 mini strip with `you` highlight. `BeforeAfter`: the two `mini` rows `DATI` / `NGAYON`. `TimerBar`: width transition from 100% to 0% over the remaining time of `[t0, t0+dur]`, correct on mount mid-window (spec §8 timer bar). All names are text nodes.

- [ ] **Step 1:** `npm run tsc:files -- components/player/LineView.tsx components/player/RankCard.tsx components/player/BeforeAfter.tsx components/player/TimerBar.tsx`. **Step 2:** rules. No runtime component tests (Step 0.7); logic lives in tested pure modules.

---

# 8. Wave 2a tasks (parallel; run after `npm run gate:1` is green)

Per-task verification as in Section 7 (never repo-wide `tsc` until a gate).

## Task 2.1: Engine core, state, sync [RF2, RF3, RF4]

**Files:** Create `lib/engine/index.ts` (overwrites the stub), `lib/engine/state.ts`, `lib/engine/sync.ts`, `tests/engine-core.test.ts`. Spec §3, §4, §5, §6 (Lobby), §9; D35, D37, D38, D39, D43.

**Interfaces:**
- Produces: the "Engine module surface" of Section 6 (`createEngine`, `initialState`, `serializeState`, `restoreState`, `buildSync`, `buildView`, `Drivers`), the `Engine` interface, and an `EngineCtx` implementation (`changed`, `persist`, `slotOf`, `pidOf`, `critical`).
- Consumes: `Driver`, `EngineCtx`, `EngineDeps`, `HostSender`, `Backend`; `assignGroups`, `pickFairRound` (1.2); `rankSlots`, `topN` (1.1); the three drivers via `import { roundDriver } from './round'`, `puzzleDriver` from `'./puzzle'`, `finalDriver` from `'./final'` (relative to `lib/engine/`; **not** `../puzzle`, which is `lib/puzzle.ts`). Tests inject stub drivers through `createEngine`'s third parameter.

Behavior:
- `initialState`: `phase:'lobby'`, `chatOn:true`, `drawnRound:-1`, `drawnPuzzles:false`, `sentStart:false`, `prevRank:[]`, `recentIds:[]`, empty maps, `speed`.
- `onActions(rows, players)`: merge `players` (new slots only, calling `send.setAudience` once groups are known); for each row in ascending id: skip if `id` is in `recentIds`; record it (bounded to 300); `lastActionId = max`; unknown `pid` ignored; `hello`: ignore in the lobby (D5), else rate-limit per pid (ignore if `now - helloSeen[pid] < 1000`) and `send.priv(pid,'sync', () => buildSync(st, slot))`; other kinds go to the active driver. `pullAfter() = max(0, lastActionId - PACE.PULL_OVERLAP)`.
- `startGame()`: requires `players.length >= MIN_PLAYERS` (throws otherwise); `backend.closeLobby`; `assignGroups`; `pickFairRound`; `send.setAudience({players, groupSizes})`; `send.priv(pid,'you',{slot,g})` for every player; then `ctx.critical(() => send.room('start',{nicks,grp}))`; then `clock.sleep(scale(START_WAIT_MS))`; `phase='round'`, `r=0`; `roundDriver.enter(ctx,'role')`. Names go out only here and in `sync`.
- `tick()`: if `paused` return; loop `driver.tick(ctx)` while it returns `'advanced'` (cap 50). On `'done'`: `round -> puzzle` (set `st.r = 0`, `phase='puzzle'`) `-> final`. Pause (D26): drivers call `ctx.changed()` at step boundaries; when `pauseRequested` and a boundary is reached the engine sets `paused=true` and holds the next `enter` until `resume()`.
- `skip()` forwards (D28). `setChat(on)` sets `st.chatOn` and sends one `chat_toggle` via `ctx.critical`.
- `changed()`: notify subscribers and enqueue a save in one **serialized promise chain** with a sequence number; a save that finishes after a newer one has already been written is dropped; failures `console.warn` and never block. `persist()` awaits the chain's tail after enqueueing the current state.
- Restore (D38): `createEngine(deps, restored)` adopts the snapshot; on the first `tick` calls the active driver's `enter(ctx, st.step, {restore:true})`; the driver resumes with the saved `deadline`/`accuseOpenAt`, resends nothing when `sentStart` is true, and **never recomputes a scored result**: when `st.step==='result'` it resends `st.lastResult` only if `sentStart` is false.
- `buildSync` includes only the requester's own role; `result` only when `st.step==='result'`; `puzzle` never includes `right`; includes the window fields, `order`/`line` of the requester's group, `tot`, `rk`, `mv`, `chatOn`, `answered` (the requester's action for the current step exists), `serverNow = clock.now()` (pass via an optional parameter; default `0` in tests).
- `buildView`: `groups[i].sumingit` and `.cut` **only** when `step==='result'`; `top10` from `rank.ts` with nicks; `podium` only in final; `closing` true in final; `exampleGroup` = group of slot 0.

- [ ] **Step 1: Failing tests** `tests/engine-core.test.ts` (FakeClock, FakeBackend, FakeNetwork, real `SendQueue`, stub drivers): lobby close needs >= 10 players; `you` goes to each pid before `start`; `start.nicks[slot]` matches; lobby `hello` gets no reply, later `hello` gets one private `sync` and is rate-limited; **[RF4]** duplicate ids ignored via `recentIds`; a row with a lower id arriving late (via `commitDelayMs`) is still processed exactly once when pulled with `pullAfter()`; unknown pid ignored; `serializeState` for 60 players with 12 groups and 3 puzzles each is `<= 50_000` bytes; `restoreState(serializeState(x))` deep-equals; **[RF3]** restore with `sentStart:true` sends nothing, with `sentStart:false` resends the opening only; two overlapping `hostSave` calls resolving out of order never leave the older snapshot stored; `buildSync` for a non-Sumingit never contains the Sumingit slot before result (property test); `buildView` hides `sumingit`/`cut` unless `step==='result'`; `setChat(false)` sends exactly one `chat_toggle`; pause holds the next step at a boundary and resume continues; `tick()` after an 8 s FakeClock jump loops through several due steps in one call.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus `npm run tsc:files -- lib/engine/index.ts lib/engine/state.ts lib/engine/sync.ts tests/engine-core.test.ts`, rules.

## Task 2.2: Round driver [RF3, RF4, RF5]

**Files:** Create `lib/engine/round.ts` (overwrites the stub), `tests/engine-round.test.ts`. Spec §6 Phase 2, §7, §9; demo `playRound`, `newGroup`, `scoreRound`; D12, D14 to D16, D37, D38.

**Interfaces:**
- Produces: `export const roundDriver: Driver;`
- Consumes: `Driver`, `EngineCtx`; `drawRound` (1.2); `scoreRound` (1.1); `rankSlots`, `rankMoves`, `topN` (1.1); `T`, `PACE`, `EventMap`.

Per-step `enter(ctx, step, opts)` semantics (each step is restartable; `restore:true` with `sentStart` true does nothing):

| Step | Fresh entry | Restore with `sentStart` false |
| --- | --- | --- |
| `role` | If `st.drawnRound !== r`: `drawRound` (round `r === st.fairRound` is fair), fill `st.groups` (`order`, `sumingit`, `after = order`, `cutAt = null`, `cutTime = null`, `accuse = {}`), set `drawnRound = r`, **`await ctx.persist()`**. Then `send.priv` the `role` to **every** player (S to that group's Sumingit, I to all others; all I in the fair round); then `await ctx.critical(() => send.room('round_start', () => ({r, t0: clock.now(), wr: scale(T.ROLE_MS), wa: scale(4*1000), wm: scale(T.GALAW_MS), wc: scale(T.ACCUSE_MS)})))`; `stepStart` = returned time; one `send.group(g,'order',{r,order})` per group; `deadline = stepStart + scale(T.ROLE_MS)`; `sentStart = true`; `ctx.changed()`. | reuse the persisted draw (never redraw), redo the sends above |
| `memorize` | `deadline += scale(T.MEMORIZE_STEPS*T.MEMORIZE_STEP_MS)`; `galawStart = deadline`; no sends | n/a (no sends) |
| `galaw` | `deadline = galawStart + scale(T.GALAW_MS)` | keep saved values |
| `accuse` | `await ctx.critical(() => send.room('accuse_open', () => ({r, t0: clock.now(), dur: scale(T.ACCUSE_MS)})))`; `accuseOpenAt` = returned time; `accuseDur = scale(T.ACCUSE_MS)`; `deadline = accuseOpenAt + accuseDur`; `sentStart = true` | if `sentStart` true: keep `accuseOpenAt`/`deadline` (no resend, no extra time); else resend |
| `result` | `scoreRound` per group (once; guard with `lastResult?.r === r`), add deltas to `st.score`, `rankSlots`, `rankMoves(st.prevRank, rk)`, `st.prevRank = rk`; build `ResultPayload` (`s[g]`, `d` by slot, `top = topN(score,10)`, `rk`, `mv`, `tot = score`); store in `st.lastResult`; `await ctx.critical(() => send.room('result', payload))`; `deadline = sentAt + scale(T.ROUND_RESULT_MS)`; `sentStart = true`; `ctx.changed()` | resend `st.lastResult` only; never rescore |

`onAction`:
- `cut`: accept only if the sender is that group's Sumingit, `payload.r === st.r`, `st.step === 'galaw'`, no cut yet, and `at` is an integer with `0 <= at < index of the Sumingit in order` (D15). Accept: `after` = order with the Sumingit moved to `at`; `cutAt = at`; `cutTime = clock.now()`; `send.group(g,'line',{r, order: after, at})`.
- `bluff`: only from the Sumingit in galaw; recorded (no early end).
- `accuse`: accept if step is `accuse`, `r` matches, sender is an Inspector of the round (not the Sumingit), `pick` is `-1` or a member of the sender's group other than the sender, and `row.created_at <= accuseOpenAt + accuseDur`; `t = max(0, created_at - accuseOpenAt)`, `at = created_at`; **last wins by greater `created_at`**.
- Everything else is ignored silently.

`tick`:
- `galaw`: a group is finished when `cutTime !== null && clock.now() >= cutTime + scale(CUT_SHOW_MS)`. Advance to `accuse` when `now >= deadline` **or** every group is finished (D14; never in the fair round, and never when any group lacks a cut).
- `accuse`: advance to `result` at `deadline` or when every Inspector of every group has an entry.
- Other steps: advance at `deadline`. After `result` of round 2 return `'done'`; otherwise `r += 1` and enter `role`.
- Skip (D28): `deadline = clock.now()` (for galaw also mark all groups finished).

- [ ] **Step 1: Failing tests** `tests/engine-round.test.ts` (FakeClock, FakeBackend, FakeNetwork, real `SendQueue`, minimal harness): 3 rounds complete; exactly one fair round (`s` all `-1`) at `fairRound`; no Sumingit repeats per group; `S` roles sent once per non-fair group, to the right pid, **before** `round_start`; `round_start.t0` equals the actual send time and carries `wr`; **D14**: with 12 groups where only one Sumingit cuts at galaw+1 s, galaw still lasts 8 s (the other 11 groups can still cut); when all 12 cut, galaw ends 1.5 s after the **last** cut; a bluff in any group keeps the full 8 s; the fair round always lasts 8 s; `cut` before galaw (during role or memorize) ignored; `cut` by a non-Sumingit ignored; second `cut` ignored; `at` equal to the Sumingit's index, negative, fractional, or `'1'` ignored and does not block a later valid cut; `accuse` by the Sumingit ignored; `accuse` at `accuseOpenAt + accuseDur + 1` ignored; last valid accuse wins by `created_at` even when arrival order differs; pick outside the group ignored; stale `r` ignored; early end when all Inspectors answered; scores equal `scoreRound`; **[RF3]** restore during `role` with the draw persisted reuses the same Sumingits and resends the same roles; restore during `accuse` keeps `accuseOpenAt` (a pre-restore accuse scores the same as in an uninterrupted game) and does not resend `accuse_open`; restore during `result` resends `lastResult` without rescoring; secrecy: no earlier payload contains the Sumingit slot under `s`/`sumingit` (the `line` event is allowed, D32); first result `mv` all zeros; `speed=0.4` makes the galaw deadline 3.2 s and `wr` 1400; skip during `accuse` produces a result; a dropped silent Inspector gives the Sumingit +50 and scores 0 himself; a group with 3 active players still completes.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus `npm run tsc:files -- lib/engine/round.ts tests/engine-round.test.ts`, rules.

## Task 2.3: Puzzle and final drivers [RF1, RF3, RF4]

**Files:** Create `lib/engine/puzzle.ts`, `lib/engine/final.ts` (overwrite the stubs), `tests/engine-puzzle.test.ts`. Spec §6 Phase 3 and Finale, §7; demo `playPuzzle`, `enter4`.

**Interfaces:**
- Produces: `export const puzzleDriver: Driver; export const finalDriver: Driver;`
- Consumes: `genPuzzles` via `import { genPuzzles } from '../puzzle'` (this is `lib/puzzle.ts`, not `lib/engine/puzzle.ts`), `scorePuzzle`, `rankSlots`, `rankMoves`, `topN` (1.1), `T`, `EventMap`.

Per-step `enter` semantics:

| Step | Fresh entry | Restore with `sentStart` false |
| --- | --- | --- |
| `watch` | First puzzle: if `!st.drawnPuzzles`: `st.puzzles[g] = genPuzzles({group: members, outsiders: all other slots, rng})`, `drawnPuzzles = true`, **`await ctx.persist()`** (the engine already set `st.r = 0`). Clear `pzAnswers`/`pzAt`. `await ctx.critical(() => send.room('puzzle_start', () => ({p: r, t0: clock.now(), dur: scale(T.PUZ_WATCH_MS + T.PUZ_STEP_MS*opsLen + T.PUZ_ANSWER_MS), wans: scale(T.PUZ_ANSWER_MS)})))` (`opsLen` = 1, 3, 5 for puzzle 0, 1, 2); then one `send.group(g,'puzzle',{p, names, ops, ask, opts})` per group (never `right`); `answerOpenAt = t0 + dur - wans`; `deadline = answerOpenAt`; `sentStart = true` | reuse the persisted puzzles; redo sends |
| `answer` | `deadline = answerOpenAt + scale(T.PUZ_ANSWER_MS)`; **no `chat_toggle`** (D2) | keep saved times |
| `result` | `scorePuzzle` per group once (guard `lastResult?.p === r`); update `st.score`, ranks as in 2.2; `PuzzleResultPayload{p, ans, d, top, rk, mv, tot}`; `send.room('puzzle_result')`; `deadline = sentAt + scale(T.PUZ_RESULT_MS)`; `sentStart = true` | resend `lastResult` only |

`onAction` `answer`: accept if step is `answer`, `payload.p === st.r`, option index is an integer `0..3`, the sender has no earlier answer for this puzzle, or this row has a **smaller** `created_at` than the stored one (first wins by `created_at`, D37); ignore rows with `created_at > deadline`. `tick`: `watch` to `answer` at `deadline`; `answer` to `result` at `deadline` or when every player has answered; `result` to the next puzzle or `'done'` after puzzle 2. Skip sets `deadline = now`.

`finalDriver.enter(ctx,'result')`: `send.room('final', {podium: topN(score,3), rk, tot})` via `ctx.critical`; `sentStart = true`; `ctx.changed()`. `tick` returns `'idle'` forever. On restore with `sentStart` true nothing is resent.

- [ ] **Step 1: Failing tests** `tests/engine-puzzle.test.ts`: puzzle payloads never contain `right`; `puzzle_start.dur` equals `scale(2500 + 1700*ops + 15000)` for ops of 1, 3, 5 and `wans` equals `scale(15000)`; `st.r` starts at 0 for the first puzzle; **[RF1]** group sizes 4, 5 and 6 produce valid puzzles; first answer wins; a second answer ignored unless it has a smaller `created_at`; option `4`, `-1`, `1.5`, `'a'` ignored; stale `p` ignored; answers after the deadline ignored; early end when all answered; scores `+150` / `0` equal `scorePuzzle`; no `chat_toggle` is sent; **[RF3]** a restore during `watch` reuses the persisted puzzles (same options), during `result` does not rescore; final podium equals the top 3 by `rankSlots` with the lower-slot tie-break; final payload has `tot`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS plus `npm run tsc:files -- lib/engine/puzzle.ts lib/engine/final.ts tests/engine-puzzle.test.ts`, rules.

## Task 2.4: Full-game simulation and audits (test-first, written from the spec, not from the engine) [RF2, RF3, RF4, RF5]

**Files:** Create `tests/sim/harness.ts`, `tests/sim/audits.ts`, `tests/sim/full-game.test.ts`, `tests/sim/audits.test.ts`, `scripts/sim-game.ts`. Spec §5, §6, §9, §12.

**Interfaces:**
- Produces:
  ```ts
  export interface GameLog {
    net: FakeNetwork; engine: Engine; slots: number[]; pids: string[];
    seen: Map<number, Array<{ at: number; channel: string; event: string; payload: unknown }>>;   // per player slot
    snapshotBytes: number[]; finalPayload: EvFinal | null; simSeconds: number;
    results: Array<{ kind: 'result' | 'puzzle_result'; payload: ResultPayload | PuzzleResultPayload }>;
  }
  export async function runGame(o: { n: number; seed: number; speed?: number; chat?: boolean; restoreAt?: number[]; dropPids?: number[]; hostBlackouts?: number; dropDeliveries?: Array<{ slot: number; event: string }>; lateGroupJoinSlots?: number[]; commitJitter?: boolean }): Promise<GameLog>;
  export function auditSecrecy(log: GameLog): string[];   // violations
  export function auditPacing(log: GameLog): string[];    // violations
  ```
  `scripts/sim-game.ts` (no top-level await; wrap in `main()`) runs `n=60` and `n=13`, prints PASS or the violations, exits 1 on failure.
- Consumes: only public `createEngine`, `Engine`, `FakeClock`, `FakeBackend`, `FakeNetwork`, `SendQueue`, `Recorder`, protocol types, `mulberry32`, `serializeState`, `canSend`. Does **not** import `lib/engine/round|puzzle|final`.

Harness behavior: virtual players (one `PlayerTransport` each) join, then behave: on `round_start` compute `galawAt = t0 + wr + wa` and, if their role is `S`, `cut` at `galawAt + 1..3 s` (30 percent `bluff`); on `accuse_open` accuse a random name after 1 to 12 s; on `puzzle` answer a random option after 1 to 12 s; with `chat:true` every player chats whenever `canSend` allows (saturated). The harness advances `FakeClock` in 50 ms steps, calls `engine.tick()` every `T.TICK_MS` and `engine.onActions` from `backend.hostPull(engine.pullAfter())` every `PACE.HOST_POLL_MS`. A game ends at the `final` event or after 30 simulated minutes (failure).

- [ ] **Step 1: Write the tests** (they fail until Wave 2a engine lands; expected):
  1. `n=60,seed=1`: reaches `final`; 3 round results and 3 puzzle results; podium equals the top 3 by total.
  2. **[RF1]** `n=10,13,14,17,59` all reach `final`.
  3. No slot is the Sumingit twice across rounds; the fair round has `s` all `-1`; each player's final score equals the sum of the `d` values they saw; **bots really cut**: in non-fair rounds at least one group's `after` differs from `order` (guards the galaw-timing bug).
  4. `auditSecrecy` (D32): before the first `result` of round `r`, no room or group payload contains key `s`, `sumingit`, `right`, `ans`; `line` events are allowed; `role: 'S'` appears only on `p-{pid}` and only for the actual Sumingit's pid; every `puzzle` event has no `right`; every `sync` carries only the requester's own role and no `result` unless `step==='result'`; in bluff and fair rounds no payload identifies the Sumingit.
  5. `auditPacing`: privates >= 25 ms apart; room messages >= 1200 ms apart; **[RF5]** `net.peakPerSecond() < 100` for `n=60` with `chat:true` (saturated chat obeying `canSend`), and host-only traffic (events excluding `chat`) `<= 90` in every window; every sent payload `< 6 KB` (spec §4 rule 7: check `start`, `sync`, `result`, `final`).
  6. Snapshot size: `serializeState(engine.getState())` `<= 50_000` bytes at every step.
  7. **[RF3]** Host restore at 20, 45, 70, 100 simulated seconds (serialize, new engine with `restored`, continue): reaches `final`; final totals equal the sum of the `d` the players saw (no double scoring); Sumingits and puzzle options identical before and after the restore; a restore in the lobby keeps the same room and players.
  8. **[RF2]** At 3 random times a player drops its transport, reconnects, sends `hello`, and receives a `sync` whose `phase`/`step`/`r`/`p` equal the engine state; a player whose `grp` join completes 2.5 s late receives `sync` with `order`; `dropDeliveries` (one lost `accuse_open`, one lost `result`) is recovered at the next step event.
  9. **[RF5]** Throttled host: `hostBlackouts: 3` skips `tick()` for 8 simulated seconds at random points; the game still reaches `final`; for every accuse window `result_time - accuse_open_time <= 15 s + longest blackout + T.TICK_MS` (early end allowed, so the bound is an upper bound only); and total game duration with blackouts is within 30 s of the duration without.
  10. Dropped players: `dropPids` (one silent Inspector in a group) never act; the game completes; that player's per-round delta is exactly 0; the group's Sumingit gets exactly +50 for him; a group reduced to 3 active players still completes.
  11. `speed=0.4`: the whole game finishes in `<= 45 percent` of the simulated time of `speed=1` plus pacing slack; a virtual **phone** (using `stepAt` from payload fields only) is in the correct step at every sampled instant.
  12. **[RF4]** `commitJitter: true` (rows commit out of order) loses no accuse or answer: every Inspector who accused before the window closed is scored.
- [ ] **Step 2:** Run `node scripts/run-tests.mjs tests/sim` now: **expected FAIL** (engine missing). The orchestrator owns the re-run after 2.1 to 2.3 merge.
- [ ] **Step 3:** Implement `harness.ts`, `audits.ts`, `scripts/sim-game.ts`. `tests/sim/audits.test.ts` unit-tests the audits themselves: a fabricated log with a leaked `s` is reported; a fabricated pacing log with two room messages 500 ms apart is reported; a log with a `line` event is not.

## Task 2.5: Player screens A (join, wait, role, memorize, galaw)

**Files:** Create `components/player/{Join,Waiting,RoleCard,Tandaan,Galaw}.tsx`. Demo `view()` phase 0 and phase 1 up to `galaw`; D27, D40, D41.

**Interfaces:**
- Produces: `Join({ nick, error, joining, onChange, onJoin })`, `Waiting({ nick, slot })`, `RoleCard({ role, mates })`, `Tandaan({ order, nicks, meSlot, tickets, remainingMs, perStepMs })`, `Galaw({ role, order, nicks, meSlot, tickets, line, onCut(at), onBluff(), done })` where `done: 'cut' | 'bluff' | null`.
- Consumes: `PlayerState`; `LineView`, `TimerBar` (1.17); `roleCard`, `galawText`, `joinErrorCard`, `STEP_TAG` (1.8); `Screen` helpers.

Behavior (copy exact demo text and structure): `Join`: input `maxLength=12`, **empty default** (D27), submit disables while joining, error card from `joinErrorCard` (`full` shows `Puno na!` + the `60 / 60 na ang pila.` card). `RoleCard`: role kicker, `INSPECTOR` / `SUMINGIT`, body, `Kagrupo mo: …`. `Tandaan`: the line (with `#ticket` chips), `Tandaan ang pila`, the big countdown `ceil(remainingMs / perStepMs)` (4, 3, 2, 1). `Galaw` Sumingit: `Saan ka sisingit?` hint, options `Sa harap ni <name>` only for indices `0..myIndex-1` (index 0 labeled `(unahan)`), `kbd` labels 1 to 4 and `keydown` handler for keys `1`-`4` (ignored while typing in an input, D40), `Huwag sumingit (mag-bluff)`; after one tap the options are replaced by `galawText({role:'S', done})` heading and note (`Nakasingit ka!` / `Nag-bluff ka`, `Hintayin kung mahuhuli ka.` / `Walang gagalaw sa pila. Hintayin ang usapan.`); the line shows the cut result from `line`. Inspector galaw: `Panoorin ang pila`. All names are text nodes.

- [ ] **Step 1:** `npm run tsc:files -- components/player/Join.tsx components/player/Waiting.tsx components/player/RoleCard.tsx components/player/Tandaan.tsx components/player/Galaw.tsx`; rules. Report the demo line each screen mirrors.

## Task 2.6: Player screens B (accuse, result, final)

**Files:** Create `components/player/{Accuse,Result,Final}.tsx`. Demo `view()` accuse, result, final; `rankCardHTML`, `baHTML`; D18, D19, D33.

**Interfaces:**
- Produces: `Accuse({ state, nicks, onAccuse(pick), now })`, `Result({ state })`, `Final({ state })`.
- Consumes: `PlayerState`; `LineView`, `RankCard`, `BeforeAfter`, `TimerBar` (1.17); `buildRankCard` (1.1); `accuseText`, `roundTitle`, `resultLog`, `resultReveal`, `ruleLine`, `fifoLines`, `FINAL` (1.8).

Behavior: **Accuse** shows the line, a `TimerBar` from `state.t0/state.dur` (spec §8), the group's other members sorted by nickname (`localeCompare`) plus `Walang sumingit` (`pick = -1`, full-width); the Sumingit sees `Hintayin ang mga Inspector` with `Sumagot na: x / N`; after one tap `Naipadala na ✓` (UI locks after one answer; the engine's last-wins rule is for resilience). **Result** (everything derived from `roundResult`, `puzzleResult` via D19): points `+/−` (`d[slot]`), `roundTitle`, `resultLog`, `RankCard`, `BeforeAfter` only after a cut (D33), otherwise the `Walang gumalaw sa pila` line, `resultReveal` lines (`Ang Sumingit ay si X` / `Ikaw ang Sumingit` / `Patas na round…`, `Tama: n / N.`), `ruleLine`, the complete `fifoLines`. **Final**: rank, points, top 3 mini strip, `Nasa top 3 ka!` when rank <= 3, `FINAL.player(top3)` paragraphs.

- [ ] **Step 1:** `npm run tsc:files -- components/player/Accuse.tsx components/player/Result.tsx components/player/Final.tsx`; rules.

## Task 2.7: Puzzle screen [RF1]

**Files:** Create `components/player/Puzzle.tsx`. Demo `view()` phase 2, `playPuzzle` animation; D13, D19, D40.

**Interfaces:**
- Produces: `Puzzle({ state, nicks, now, onAnswer(i) })`.
- Consumes: `PuzzlePayload`; `puzzleTimeline`, `applyOps`, `askText`, `explainPuzzle` (1.3); `DIFF_LABELS`; `LineView`, `RankCard`, `TimerBar` (1.17); `pzResultTitle` (1.8); `stepAt` (1.15).

Behavior: always render the group's `LineView` (bare positions, no tickets: D41) in `watch`, `answer` and `result` (demo `slotHTML`). During `watch`, show the starting line until `timeline.watchEnd`, then apply one op every `timeline.stepMs`; derive the current op index as `floor((now - timeline.watchEnd) / timeline.stepMs) + 1` (clamped to `0..ops.length`) so a mid-animation refresh shows the correct state immediately instead of restarting; history list like the demo `story` (`Tinawag si X.` / `Dumating si X at pumila.`). In `answer`: question (`askText`), a `TimerBar` for the answer window, 4 options (each `Slot[]` rendered as nicknames joined by `, `) with `kbd` 1 to 4 and keyboard shortcuts (D40), locked after one tap, `Naipadala na ✓`. In `result`: right option text, `+150`/`0`, `explainPuzzle`, `Tama sa grupo <name>: n / <size>` (D19), `RankCard`. Difficulty label from `DIFF_LABELS[p]`.

- [ ] **Step 1:** `npm run tsc:files -- components/player/Puzzle.tsx`; rules.

## Task 2.8: Chat component [RF5]

**Files:** Create `components/player/Chat.tsx`. Demo `renderChat`, `chatQuick`, `sendChat`; D1, D42; spec §8 chat box.

**Interfaces:**
- Produces: `Chat({ messages, nicks, meSlot, window, hostOn, quick, onSend(text): boolean, autoOpenKey })` where `window = { open: boolean; openAt: number; closesAt: number }` from `chatWindow` (1.15).
- Consumes: `canSend` (1.16); `chatQuick`, `chatHeaderPreview`, `SYS` (1.8).

Behavior: **hidden entirely when `!hostOn`** (spec §8: "closes (hidden) when `chat_toggle.on` is false"). Collapsible header with unread badge and preview (`chatHeaderPreview`), list (`aria-live="polite"`) including `sys` lines (slot `-1`), quick chips (disabled when not live), input `maxLength=80`, `Send`. On phones the box **auto-opens** when `autoOpenKey` changes to a live window and **collapses** when the result arrives (demo 574, 579, 647, 655). Send goes through `canSend` (passing `g`, `openAt`, `closesAt` from `chatWindow`, and `lastChatSelf`/`lastChatGroup` from state); the input and chips are disabled when `canSend` would refuse for `closed`/`lead`. PlayerApp (Task 2.11) mounts Chat only in `round` and `puzzle` phases (demo 434), not in the lobby or final.

- [ ] **Step 1:** `npm run tsc:files -- components/player/Chat.tsx`; rules.

## Task 2.9: Host views and banners

**Files:** Create `components/host/{RoundView,PuzzleView,Podium,Top10,GroupCard}.tsx`, `lib/host-banners.ts`, `tests/host-banners.test.ts`. Spec §8 (Host). Demo `playRound` host markup (555), `paintRank`, `enter4`, `glanes` (lobby only). **Note:** the demo host round screen has no group grid; the group cards in `RoundView` come from spec §8 ("groups with line animation") and are logged as decision D44 (spec-driven, not demo-driven).

**Interfaces:**
- Produces: `RoundView({ view })`, `PuzzleView({ view })`, `Podium({ view })`, `Top10({ rows })`, `GroupCard({ group, example, nicks })`; pure `lib/host-banners.ts`: `export function roundBanner(view: HostView): { title: string; body: string; good: boolean } | null` (non-null **only** when `view.step === 'result'`), `export function puzzleBanner(view: HostView): { title: string; body: string } | null`, `export function hostStepTag(view: HostView): string`.
- Consumes: `HostView` only (these never import the engine or `HostState`); `roundBannerText`, `PUZZLE_BANNER`, `STEP_TAG`, `hostFeed`, `FINAL` (1.8); `TimerBar` (1.17).

Behavior: Round: `Round n / 3 · …` label, step tag (`hostStepTag`), `TimerBar` from `view.timer`, `Sumagot na: x / y`, group cards with line chips (names from `view.players`), Top 10 with ▲▼ marks (`mv`), banner only via `roundBanner`. At `step==='result'` only: flag the Sumingit chip per group (`group.sumingit`, `group.cut`). Puzzle: label, difficulty tag, one example-group animation (`view.exampleGroup`), answered count, Top 10 after the result. Podium: 3 pods (1 centered), `Final na ranking ng mga player`, the three closing lines (`FINAL.host`). All host text >= 18 px via `host.css`.

- [ ] **Step 1: Failing test** `tests/host-banners.test.ts`: `roundBanner` returns `null` for every `step` except `'result'` (iterate all steps); at `result` it names the Sumingit and the `Tama: n / N`; fair-round wording; `puzzleBanner` only at puzzle `result`; no output string before result contains any nickname that appears as a Sumingit in the supplied view fixture.
- [ ] **Step 2:** FAIL. **Step 3:** Implement helpers, then the components. **Step 4:** PASS; `npm run tsc:files -- components/host/RoundView.tsx components/host/PuzzleView.tsx components/host/Podium.tsx components/host/Top10.tsx components/host/GroupCard.tsx lib/host-banners.ts`; rules; `node scripts/check-host-fonts.mjs`.

## Task 2.10: Bot test

**Files:** Create `scripts/bots.mjs`, `scripts/bots-helpers.mjs`, `scripts/bots-helpers.d.mts`, `tests/bots-selfcheck.test.ts`. Spec §12 (Bot test); D1, D21.

**Interfaces:** CLI `node scripts/bots.mjs <CODE> <N> [--dry]`; self-contained JavaScript using only `@supabase/supabase-js`; reads `NEXT_PUBLIC_*` from the environment or `.env.local`. `scripts/bots-helpers.mjs` exports pure helpers `bucketCounter()`, `pickAccuse(nicks, grp, slot, g, rng)`, `parseArgs(argv)`, `chatAllowed(a)` (mirrors `lib/chat-rules.ts` rules and constants: 6000 ms self cooldown, 3000 ms group gap, 250 ms per-group stagger, 1500 ms close lead). `bots-helpers.d.mts` declares their types so `tests/bots-selfcheck.test.ts` (imports `../scripts/bots-helpers.mjs`) type-checks under strict `tsc`.

Behavior: exactly the spec's bots (join `bot1`..`botN` with random UUID pids, random 0 to 2 s jitter before channel joins), with these **corrections**: on `round_start` compute `galawAt = t0 + wr + wa` and, if the bot's role is `S`, send `cut` at `galawAt + 1..3 s` (30 percent `bluff`) with `at` valid for its index (the spec's "1 to 3 s after role" lands before galaw and would be ignored); on `accuse_open` random accuse after 1 to 12 s using `start.nicks` slots of its own group; on `puzzle` random `answer` after 1 to 12 s; chat only when `chatAllowed` (saturated attempts every 250 ms). **Aggregate counter** (D21): one shared per-second bucket counts every bot send and every bot receive, plus **each distinct host message once** (key = channel + event + JSON of payload) as a host send; at the end print aggregate peak and average, bot 1's own received peak, count of `CHANNEL_ERROR`/`CLOSED`, and the last `final` payload. Exit code 1 if aggregate peak >= 100, bot-1 peak >= 100, or any `CHANNEL_ERROR`. `--dry` prints the plan with no network.

- [ ] **Step 1: Failing tests** `tests/bots-selfcheck.test.ts`: `bucketCounter` sliding peak; `pickAccuse` picks a member of the bot's group other than itself or `-1`; `parseArgs`; `chatAllowed` agrees with `canSend` on a table of 8 cases (import `canSend` from `../lib/chat-rules`).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS; `node scripts/bots.mjs --dry ABCD 5` exits 0; rules.

---

# 9. Wave 2b tasks (parallel; run after Wave 2a components exist)

## Task 2.11: Player app (hook, pages, shell) [RF2]

**Files:** Create `lib/usePlayer.ts`, `app/[code]/page.tsx`, `app/page.tsx`, `components/player/PlayerApp.tsx`. Spec §4, §8 (Player), §9; D22, D24, D42.

**Interfaces:**
- Produces:
  ```ts
  export function usePlayer(code: string): { state: PlayerState; screen: Screen; join(nick: string): Promise<void>; cut(at: number): void; bluff(): void; accuse(pick: Slot | -1): void; answer(i: number): void; sendChat(text: string): boolean; sync(): void; now(): number };
  ```
- Consumes: `playerReducer`, `initialPlayer`, `screenFor`, `stepAt`, `chatWindow` (1.15); `canSend` (1.16); `createBackend`, `createPlayerTransport`, `getSupabase`, `RealClock` (1.5); every player component (2.5 to 2.8, 1.17); `joinErrorCard` (1.8).

Behavior:
- `pid`/`nick` persist in `localStorage` under `pila:<code>` (guarded `try/catch`; works without storage). `pid = crypto.randomUUID()` with a fallback from `crypto.getRandomValues` in insecure contexts. `getSupabase()` is called **only inside effects and handlers** (never during render, so `next build` works without env).
- Join flow: measure clock offset (`RealClock.measure`, 3 `serverNow` calls), `joinRoom` RPC (idempotent), subscribe `room` and `p-{pid}` (jittered), send `hello`. Group subscription starts as soon as `g` is known (from `you`, `start`, or `sync`). On the group's SUBSCRIBED, **if no `order` for the current round has arrived, send `hello`** (D22). Reconnect: on `onStatus('ok')` after `'down'` send `hello`.
- `now()` returns `clock.now()` (`Date.now` is forbidden here). Chat: `sendChat` runs `canSend` with `chatWindow`, dispatches `chatSent` and calls `transport.sendChat`; the reducer sets `lastChatSelf/lastChatGroup`.
- Pages: `app/[code]/page.tsx` and `app/page.tsx` start with `'use client'`. `/[code]`: `useParams()`, uppercases the code, renders `PlayerApp`. `/`: tiny Taglish card (title `Pila`, room-code input, button) navigating to `/<CODE>` (strings are NEW_STRINGS).
- `PlayerApp`: imports `player.css`; top bar (nick or `Room <code>`, `<pts> pts`); renders the component for `screenFor(state, now())` re-rendered every 250 ms; mounts `Chat` only for round/puzzle phases; a `Sync` control (calls `sync()`; prominent when `connection==='down'`); never uses `dangerouslySetInnerHTML`.

- [ ] **Step 1:** `npm run tsc:files -- lib/usePlayer.ts components/player/PlayerApp.tsx "app/[code]/page.tsx" app/page.tsx`; rules. **Step 2:** The orchestrator runs `npm run tsc` and `node scripts/build-check.mjs` after both 2b tasks land.

## Task 2.12: Host app (loop, hook, page, lobby, controls) [RF3, RF5]

**Files:** Create `lib/host-loop.ts`, `lib/useHost.ts`, `app/host/page.tsx`, `components/host/{HostShell,Lobby,Controls}.tsx`, `tests/host-loop.test.ts`. Spec §6 (Lobby, Host controls), §8 (Host), §9; D34, D37, D38, D39.

**Interfaces:**
- Produces:
  ```ts
  // lib/host-loop.ts (pure timing logic, testable with FakeClock)
  export interface LoopDeps { engine: Engine; backend: Backend; code: string; hostKey: string; clock: Clock; onError(e: unknown): void }
  export function startHostLoops(d: LoopDeps): () => void;   // pull every PACE.HOST_POLL_MS from engine.pullAfter(); tick every T.TICK_MS; returns stop()
  // lib/useHost.ts
  export function useHost(): { view: HostView | null; error: string | null; start(): Promise<void>; pause(): void; resume(): void; skip(): void; toggleChat(): void; resetRoom(): Promise<void> };
  ```
- Consumes: `createEngine`, `Engine`, `HostView`; `createBackend`, `createHostTransport`, `RealClock`, `speedFor`, `SendQueue`, `defaultRng` (1.5, 1.4); `RoundView`, `PuzzleView`, `Podium`, `Top10`, `GroupCard` (2.9).

Behavior:
- On mount (D39): read `localStorage` `pila:host` = `{code, hostKey}`. If present: `hostLoad`; if a snapshot exists, `createEngine(deps, snapshot)`; **if `null`, re-attach to the stored room** (`initialState(code, hostKey, speed)` plus `hostPull` to rebuild the player list) — **never** create a second room while a stored room exists. If storage is empty: `createRoom`, persist `{code, hostKey}`, and `hostSave` the initial lobby state immediately. While in the lobby, `hostSave` (debounced 1 s) whenever the player list changes.
- Loops (`startHostLoops`): `hostPull(code, hostKey, engine.pullAfter())` every 700 ms feeding `engine.onActions(rows, players)`; `lastActionId` advances only inside the engine after `onActions` returns; a failed pull calls `onError` and retries at the next interval without skipping; `engine.tick()` every 250 ms (deadline logic means a throttled tab catches up in one call).
- Lobby: code, join link `${origin}/${code}`, live player count, nickname list, `Simulan` disabled below `MIN_PLAYERS`, a keep-the-tab-in-front and disable-sleep reminder (NEW_STRINGS, spec §9/§13). Controls bar `.hctl`: Pause (label reflects `pauseRequested`/`paused`), Skip step, `Chat: ON/OFF`, Reset room (confirm, `createRoom`, replace storage). `?fast=1` is read through `speedFor(location.pathname, location.search)`. `app/host/page.tsx` starts with `'use client'`; `getSupabase()` only inside effects.
- The host screen reads only `HostView` and never receives roles; every text >= 18 px via `host.css`.

- [ ] **Step 1: Failing tests** `tests/host-loop.test.ts` (FakeClock, FakeBackend, a scripted engine double): pulls every 700 ms using `pullAfter()`; a throwing pull is retried at the next interval and no rows are skipped; `tick` is called every 250 ms; after an 8 s clock jump a single tick call is made (the engine loops internally) and no pull is skipped twice; `stop()` stops both loops; **[RF3]** a restart with a stored room and `hostLoad` returning `null` re-attaches (does not call `createRoom`).
- [ ] **Step 2:** FAIL. **Step 3:** Implement `host-loop.ts`, then the rest. **Step 4:** PASS; `npm run tsc:files -- lib/host-loop.ts lib/useHost.ts components/host/HostShell.tsx components/host/Lobby.tsx components/host/Controls.tsx app/host/page.tsx tests/host-loop.test.ts`; rules.

---

# 10. Wave 3: integration and independent review (orchestrator plus reviewers)

- [ ] **Step 3.1: Wire and green.** Resolve BLOCKERS from Waves 1 and 2 by editing frozen contracts **only if additive** (log in `docs/DECISIONS.md`; re-dispatch affected tasks). Run `npm run gate:2` after Wave 2a (all sim tests must pass against the real engine). After Wave 2b run `npm run gate:3`. Fix failures through the owning implementers; never edit tests to pass.
- [ ] **Step 3.2: Dispatch 5 read-only reviewers in parallel** (`reviewer` agent). Each gets this plan, `SPEC.md`, `reference/pila-demo.html`, `docs/DECISIONS.md` and its scope. Each returns defects as `file:line | input | expected | severity`. The orchestrator reproduces each defect (read code or write a failing test) before sending it to an implementer.
  - **R1 Protocol and engine vs spec** §3 to §7, §9: event names, payload shapes, timings, scoring, ranking, restore semantics, `hello`/`sync`, D14 galaw rule, D37 cursor.
  - **R2 Secrecy and trust model**: every send site and selector; leaks of Sumingit identity, puzzle `right`, other players' answers, `hostKey` (must never appear in any payload or `HostView`); grep `hostKey` and `right` and justify each hit; confirm `line` is the only allowed exception (D32).
  - **R3 UI parity with the demo**: each screen vs `reference/pila-demo.html` (cite demo lines): strings, structure, classes, interactions (keys 1 to 4, kbd, ticket numbers, galaw post-tap state, result reveal lines, chat auto-open, sys lines, banners); no `dangerouslySetInnerHTML`; nickname escaping; every new string in `NEW_STRINGS`.
  - **R4 Pacing, realtime, clock**: `SendQueue` budget and rules, jitter, late `grp` subscription path, `httpSend` choice, clock offset, deadline timers, `speedFor`, phone behavior under `?fast=1`, re-derive peak events with saturated chat at groups of 5 and 6 (target <= 90), REST private volume.
  - **R5 Edge cases and test gaps**: walk spec §9 row by row and the five Review Focus items; point to the pinning test or report the gap; check acceptance rows #1 to #10 each have a gate (auto or user-run).
- [ ] **Step 3.3: Fix loop** per Section 1.5 until all five report zero open defects (re-run only the reviewer whose area changed).
- [ ] **Step 3.4: Docs.** Write `docs/RUNBOOK.md` (Section 12 gates) and finalize `docs/NEW_COPY.md`.
- [ ] **Step 3.5: Commit** `wave 3: integrated, reviewed`.

---

# 11. Wave 4: art integration (after Wave 3 is green; independent and removable)

Rules (D31): art is decorative and additive. Layout, text and behavior of Wave 2 do not change. Every image is optional: a missing asset or load failure leaves exactly the Wave 2 screen. `alt=""`; no meaning lives only in an image. Text contrast over any backdrop stays >= 4.5:1 (use an overlay gradient). Total `public/assets` <= 8 MB.

## Task 4.0: Asset registry (orchestrator, before 4.1 and 4.2)

**Files:** Create `lib/assets.ts`, `components/Art.tsx`, `scripts/gen-asset-sizes.mjs`, `lib/asset-sizes.ts` (generated by running the script), `docs/ART.md`.

```ts
// lib/assets.ts
export const ASSET_BASE = '/assets';
export type AssetName = `${'characters'|'props'|'badges'|'icons'|'ui'|'backdrops'|'rank'}/${string}`;
export const assetUrl = (name: AssetName) => `${ASSET_BASE}/${name}.webp`;
export const avatarFor = (slot: number): AssetName => `characters/avatar-${(slot % 6) + 1}`;
```
`Art({ name, width?, height?, className? })` renders `<img src alt="" loading="lazy" decoding="async" draggable={false}>` hiding itself `onError`; dimensions come from `lib/asset-sizes.ts` (generated from the output files by `scripts/gen-asset-sizes.mjs`, run in this task).

## Mapping (strict)

| Screen | Asset | Rule |
| --- | --- | --- |
| Player role card | `badges/role-sumingit` / `badges/role-imbestigador` | above the demo's role text (D25) |
| Player result | `badges/role-walang-sumingit` when `s[g] === -1`; `badges/role-maling-hinala` when the Inspector was wrong | small, beside the title |
| Player rank card | `rank/rank-up` / `rank/rank-down` when `abs(move) > 0` | added next to the move chip |
| Name rows (rank card top 3, Top 10, podium) | `avatarFor(slot)` | 24 px rows, 64 px podium |
| LineView FRONT/REAR labels | `props/sign-front`, `props/sign-rear` | 28 px beside the labels |
| Host podium | `rank/crown-1..3` above the pods | pods stay CSS |
| Host screens | lobby `backdrops/bg-lobby`; memorize and galaw `bg-lineup`; accuse `bg-accusation`; result and final `bg-results`; puzzle `bg-clues` | cover, dark overlay >= 0.72 |
| Player screens | `backdrops/bg-mobile` on `.pscreen` | overlay >= 0.85 |
| Everything else | unused in v1 | do not use |

- [ ] **Tasks 4.1 (player screens) and 4.2 (host screens):** dispatch in parallel. Files: edits to `components/player/*` and `components/host/*` limited to adding `<Art>` elements, plus backdrop rules in `player.css` / `host.css`. After each: `npm run gate:3`. Reviewer R3 re-runs to confirm **no text changed**.
- [ ] **Task 4.3:** Orchestrator verifies removability: temporarily point `ASSET_BASE` at a missing path, run `node scripts/build-check.mjs`, confirm text-only screens still build; restore.

---

# 12. Wave 5: user-run gates (written into `docs/RUNBOOK.md`; the orchestrator cannot run these)

| Gate | Steps | Pass when |
| --- | --- | --- |
| G0 | Supabase project (Singapore), run `supabase/schema.sql`, Realtime public access ON, put the two env values in `.env.local`, `npm run dev`. **Host machine:** turn off sleep, keep the host tab open and in front. | `/host` shows a 4-letter code and `/` loads with no console errors |
| G1 | `node scripts/probe-realtime.mjs` | PASS for broadcast and the private REST path |
| G2 | `/host?fast=1`, `node scripts/bots.mjs <CODE> 59`, plus one real phone | spec §12 #1 to #9: aggregate peak and bot-1 peak both < 100, zero `CHANNEL_ERROR`, **and zero `tenant_events` errors in the Supabase Realtime logs (#5)**, 61st client sees `Puno na!`, phone and host refresh recover |
| G3 | 1080p Teams share, then in the browser devtools read computed `font-size` of every text node under `.host` | all >= 18 px; no roles or Sumingit visible before result (#10) |
| G4 | Deploy to Vercel Hobby (set the two env vars), repeat G2 against the deployed URL | same |
| G5 | Day before class: open the Supabase dashboard, Restore if paused | project active |

---

# 13. Self-review (orchestrator runs this before declaring done)

**Spec coverage.**

| Spec | Task |
| --- | --- |
| §1 P0 join, lobby, auto-grouping | 1.2, 2.1, 2.5, 2.11, 2.12 |
| §1 P0 Phase 2 | 1.1, 2.2, 2.5, 2.6 |
| §1 P0 Phase 3 | 1.3, 2.3, 2.7 |
| §1 P0 ranking and podium | 1.1, 2.6, 2.9 |
| §1 P1 chat, refresh recovery | 1.15, 1.16, 2.8, 2.11 |
| §2 stack and limits | Wave 0, 1.4, 1.5 |
| §3 trust model | 2.1, 2.4 audits, R2 |
| §4 protocol and pacing | 1.4, 2.1 to 2.3, R4 |
| §5 types and state rules | Wave 0, 2.1 |
| §6 flow and timings | 2.1 to 2.3 |
| §7 scoring, draw, ranking | 1.1, 1.2 |
| §8 screens | 1.17, 2.5 to 2.9, 2.11, 2.12 |
| §9 edge cases | 1.6, 1.15, 2.1 to 2.4, 2.11, 2.12, R5 |
| §11 SQL and setup | Step 0.8, 0.13, Wave 5 |
| §12 bot test, acceptance, unit tests | 2.4, 2.10, 1.1, Wave 5 |
| §13 risks | RUNBOOK |

**Placeholder scan.** Grep the repo (excluding `docs/` and `node_modules/`) for `TODO`, `FIXME`, `XXX`, `implement later`, `not implemented:`. Zero hits.

**Type consistency.** `npm run tsc` clean; names in Section 6 are the single source of truth; fix tasks, not contracts.

**Definition of done.**
1. `npm run gate:3` green.
2. Five reviewers report zero open defects.
3. `docs/DECISIONS.md` lists every deviation (D1 to D44); `docs/NEW_COPY.md` lists every new string.
4. `git log` shows one commit per wave; working tree clean.
5. `docs/RUNBOOK.md` exists for the user-run gates.

## Final handoff message to the user (orchestrator sends after Wave 4)

State plainly: what passed automatically (gates; sim results with numbers: aggregate peak events/s at n=60 with saturated chat, host-only peak, snapshot bytes, test counts); what the user must run (G0 to G5); the decisions that differ from the spec (call out D1 chat rules, D6 `tot`, D14 galaw rule, D21 event budget, D34 host send-only, D36 extra payload fields, D20 host font sizes, D25/D31 art); the new copy strings to review; anything not verified and why.
