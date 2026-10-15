# Pila: Build Spec (1 hour, free tier, 60 players)

Oct 15, 2026 · @Bennett

## 1. Goal and scope

Build a working Pila for 10 to 60 players in about 60 minutes. It has one host page, one player page and a tiny Supabase backend. Everything runs on free tiers.

The UI, the copy (Taglish) and the game rules come from the demo file `pila-demo.html`. Do not redesign. Port the code and replace the simulated bots with real players.

| Tier | Feature | Rule |
| --- | --- | --- |
| P0 | Join with room code and nickname, lobby, auto-grouping | Must ship |
| P0 | Phase 2: 3 rounds, secret role, memorize, cut with chosen target, accuse, result | Must ship |
| P0 | Phase 3: 3 animated puzzles from the group's real names | Must ship |
| P0 | Individual ranking shown after every round and puzzle, finale podium | Must ship |
| P1 | Group chat (open only in answer windows), host chat on/off | Build if P0 is done by minute 45 |
| P1 | Refresh recovery for players | Build if time allows |
| P2 | Host snapshot restore, FIFO replay animation, QR code, sounds | Skip in v1 |

Non-goals: user accounts, a database of past games, an admin dashboard, anti-cheat beyond what Section 3 describes.

## 2. Stack and free-tier fit

Next.js on Vercel Hobby plus Supabase Free fits 60 players with wide headroom. The only tight limit is Realtime messages per second, and the pacing rules in Section 4 keep us under 60.

| Layer | Choice | Note |
| --- | --- | --- |
| App | Next.js 15 App Router, TypeScript, client components only | No server code to write |
| Styling | CSS copied from `pila-demo.html` into `globals.css` | No Tailwind, no redesign |
| Backend | Supabase Free: Postgres (3 tables, 8 functions) and Realtime Broadcast | No Supabase Auth, no Edge Functions |
| Client library | `@supabase/supabase-js` v2 | The only runtime dependency besides Next and React |
| Hosting | Vercel Hobby | Free, but for non-commercial use only. A class activity qualifies. |

Checked on 2026-10-15. An event counts as one WebSocket message sent from a client or delivered to a client. So one broadcast to 60 players costs 60 events.

| Resource | Free limit | Our peak |
| --- | --- | --- |
| Realtime concurrent connections | 200 | About 62 (60 players and 2 host tabs) |
| Realtime events per second | 100 | Under 60 by design |
| Realtime messages per month | 2 million | About 3,500 per game |
| Channel joins per second | 100 | 60 at game start |
| Broadcast payload | 256 KB | About 6 KB at most |
| Database size | 500 MB | Under 1 MB |
| API requests | Unlimited | Host: 1.5 per second. Each player: about 10 per game |
| Monthly active users | 50,000 | 0 (no accounts) |
| Supabase pause rule | Pauses after 7 days of inactivity | Open the dashboard the day before |
| Vercel Hobby transfer and calls | 100 GB, 1 million function calls | About 60 MB, 0 function calls |

The 3,500 estimate is 3 rounds at 240 events, 3 puzzles at 120, lobby and finale at 120, and about 2,000 for chat.

Sources: [Supabase Realtime limits](https://supabase.com/docs/guides/realtime/limits), [Supabase pricing](https://supabase.com/pricing), [Vercel Hobby plan](https://vercel.com/docs/plans/hobby).

## 3. Architecture and trust model

The host's browser runs the game engine. Players are thin clients. Supabase only carries messages and stores three small tables.

&#91;embedded content: data flow · 4 parts, 4 arrows\]

Players write to the database with RPC calls. The host reads them every 700 ms, runs the game, and sends the results back with Broadcast.

1. A player sends actions (join, cut, accuse, answer) to Supabase through database functions. Players cannot read the tables.
2. The host pulls new actions every 700 ms with a secret host key. The engine applies the rules and decides results.
3. The host pushes state to players with Realtime Broadcast on three kinds of channel: `room-{code}` (everyone), `grp-{code}-{g}` (one group) and `p-{pid}` (one player).
4. Everyone uses one clock: Supabase server time. Each client measures its offset at join.

| What | Protected? | How |
| --- | --- | --- |
| Who the Sumingit is | Yes | The role goes only on the private channel `p-{pid}`. The `pid` is a random UUID. Only the host key can read it from the database. |
| Other players' answers | Yes | Answers go to the `actions` table. Only the host key can read it. |
| Scores and ranking | Yes | The host computes them. Players only receive results. |
| Line and chat of another group | No | Group channel names are guessable. The risk is low, so we accept it. |
| Host key | Host device only | Random string made at room creation. Kept in the host's `localStorage`. |

Known limit: a student with devtools can spam actions or read another group's chat. They cannot read roles or answers. If the host closes the tab, the game pauses (see Section 9).

## 4. Realtime protocol

The host sends all game events with Supabase Realtime Broadcast. Players only listen. Players send actions with the `submit_action` RPC, except chat (see below).

### Channels

| Channel | Who listens | Use |
| --- | --- | --- |
| `room-{code}` | All players and host | Phase and timer events. Same data for everyone. |
| `grp-{code}-{g}` | Players of group g, and host | Line order, line changes, chat of the group. |
| `p-{pid}` | One player | Role card, own slot, full sync. `pid` is a random UUID made by the client. Only the host can list it (`host_pull`). |

Players join `room` and `p-{pid}` at join time. They join `grp` after the `you` event. Add a random delay of 0 to 2 seconds before each join, so 60 phones do not join in the same second. The host listens on `room` and the 12 `grp` channels only. The host sends privates over the REST path (`channel.httpSend` if your version has it, else `send` on an unsubscribed channel).

### Events

All payloads use slot numbers (0 to 59), not names. Names go out once, in `start`.

| Channel | Event | Payload | When |
| --- | --- | --- | --- |
| `p-{pid}` | `you` | `{slot, g}` | After lobby close |
| `p-{pid}` | `role` | `{r, role}`. Role is `I` (Inspector) or `S` (Sumingit). In the fair round all get `I`. | Before `round_start` |
| `p-{pid}` | `sync` | `{phase, step, t0, scores, ...}` | Answer to `hello` (refresh) |
| `room` | `start` | `{nicks: string[], grp: number[]}`. Index is slot. | Lobby close |
| `room` | `round_start` | `{r, t0, wa, wm, wc}`. Times in ms. `t0` is server time. | Round begins |
| `grp` | `order` | `{r, order: slot[]}` | Same time as `round_start` |
| `grp` | `line` | `{r, order: slot[], at}` after a cut | Sumingit cuts in (once) |
| `room` | `accuse_open` | `{r, t0, dur}` | After galaw window |
| `room` | `result` | `{r, s, d, top, rk, mv}`. `s`: Sumingit slot per group (-1 if none). `d`: score change by slot. `top`: top 10 as `[slot, total]`. `rk`: rank by slot. `mv`: rank move by slot. | After accuse window |
| `room` | `puzzle_start` | `{p, t0, dur}` | Puzzle begins |
| `grp` | `puzzle` | `{p, names: slot[], ops, ask, opts?}`. No answer inside. | Same time as `puzzle_start` |
| `room` | `puzzle_result` | `{p, ans, d, top, rk, mv}`. `ans`: right answer per group. | After answer window |
| `room` | `chat_toggle` | `{on: boolean}` | Host switch, or window open and close |
| `grp` | `chat` | `{slot, text}`. Text max 80 chars. | Player sends (client broadcast) |
| `room` | `final` | `{podium: [slot, total][3], rk}` | End |

The `result` and `puzzle_result` events show the Sumingit and the answer only after the window closes. Nothing secret is in a message before that time.

### Pacing rules (stay under 100 events per second)

1. The host keeps one send queue. Every send goes through it.
2. Privates go out at 25 ms spacing (about 40 per second). All privates for a round go out before the `round_start` room message.
3. Never send two room messages less than 1.2 seconds apart.
4. Group messages (`order`, `line`, `puzzle`) go out after the room message, one group per 25 ms.
5. Chat: one message per player every 4 seconds (client limit). Chat is open only in the accuse window and the puzzle answer window (15 seconds each). Peak is 15 sends per second times 5 listeners, about 75 events per second. This is the worst moment.
6. No Presence. No typing indicator. No read receipts.
7. Payloads stay under 6 KB. `start` is the largest (about 1 KB for 60 names).

### Clock

Every client calls `server_now()` three times at join. It keeps `offset = serverNow - Date.now()` from the fastest reply. All `t0` values use server time. Clients compute the timer as `t0 + duration - (Date.now() + offset)`. The scoring time of an action is the `created_at` of its row, set by the database.

## 5. Types (copy to `lib/types.ts`)

Put these types in one file. The host engine and the player app share them.

```ts
export type Role = 'I' | 'S';              // Inspector, Sumingit
export type Slot = number;                 // 0..59, set by join_room

// ---- Action kinds (player -> host, via submit_action) ----
export type Action =
  | { kind: 'hello' }                                   // join or refresh
  | { kind: 'cut';    r: number; at: number }           // Sumingit: new index in line (0 = front)
  | { kind: 'bluff'; r: number }                        // Sumingit: no cut
  | { kind: 'accuse'; r: number; pick: Slot | -1 }      // -1 = Walang sumingit
  | { kind: 'answer'; p: number; pick: number };        // pick = option index

export interface ActionRow {
  id: number; pid: string; kind: Action['kind'];
  payload: Action; created_at: string;                  // ISO, DB clock
}

// ---- Host engine state (lives in host browser, saved with host_save) ----
export interface Player { pid: string; slot: Slot; nick: string; }

export interface RoundGroup {
  g: number;
  members: Slot[];             // base order, 5 slots (4 to 6 if N is not a multiple of 5)
  sumingit: Slot | -1;         // -1 in the fair round
  order: Slot[];               // line shown at memorize
  after: Slot[];               // line after cut
  cutAt: number | null;        // null = bluff or no action
  accuse: Record<Slot, Slot | -1 | undefined>; // pick of each Inspector
}

export interface Puzzle {
  names: Slot[];               // line at start
  ops: Array<{ op: 'deq' } | { op: 'enq'; x: Slot }>;
  ask: 'front' | 'rear' | 'order';
  opts: number[][];            // answer options; 4 for 'order', else single slots
  right: number;               // option index, never leaves the host
}

export interface HostState {
  code: string;
  hostKey: string;
  phase: 'lobby' | 'round' | 'puzzle' | 'final';
  step: string;                // 'role' | 'memorize' | 'galaw' | 'accuse' | 'result' | 'watch' | 'answer'
  r: number;                   // 0..2 for rounds, 0..2 for puzzles
  fairRound: number;           // which round (0..2) has no Sumingit
  used: Slot[];                // Sumingits already used
  players: Player[];
  groups: RoundGroup[];
  puzzles: Puzzle[][];         // per group, 3 puzzles
  score: number[];             // total by slot
  prevRank: number[];          // rank by slot before this result
  lastActionId: number;        // host_pull cursor
  chatOn: boolean;
}

// ---- Player app state ----
export interface PlayerState {
  code: string; pid: string; nick: string;
  slot?: Slot; g?: number;
  nicks: string[]; grp: number[];
  phase: HostState['phase'] | 'join' | 'wait';
  step: string; role?: Role;
  order: Slot[]; t0: number; dur: number;
  myScore: number; myRank: number; move: number;
  chat: Array<{ slot: Slot; text: string }>; chatOn: boolean;
}
```

### Rules for state

1. The engine is a plain TypeScript module (`lib/engine.ts`) with no React. The host page calls `engine.tick()` and `engine.onActions(rows)`.
2. The engine never reads the clock directly. It gets `now()` from `lib/clock.ts`. This lets the bot test run faster.
3. The engine calls `host_save` after each step change. One row, one JSON, under 50 KB.

## 6. Game flow and timings

### Lobby

1. The host opens `/host`. The app calls `create_room`. The screen shows a 4 letter code and a join link `/{code}`. Share the link in Teams chat.
2. Players open the link, type a nickname, and press Sumali. The app calls `join_room`. The player sees the waiting screen.
3. The host presses **Simulan** (minimum 10 players). The app calls `close_lobby`, and then the engine makes the groups: `G = max(2, round(N/5))`, group = `slot % G`.
4. The host sends `you` (private), then `start` (room). Wait 1.5 seconds.

### Phase 2: Hanapin ang Sumingit (3 rounds)

Before round 1 the engine picks `fairRound` at random from 0, 1, 2. In the other two rounds, each group picks one Sumingit from its members, with no repeat across rounds (`used`).

| Step | Time | Host does | Players see |
| --- | --- | --- | --- |
| role | 3.5 s | Send `role` to all (25 ms spacing), then `round_start`, then `order` per group | Role card |
| memorize | 4 x 1 s | Wait. No sends. | Line shown 4 times, one second each. Names only. |
| galaw | 8 s | Wait for `cut` or `bluff` from the Sumingit. On `cut`: send `line` to the group. First action wins. | Sumingit picks a spot or bluffs. Inspectors watch the line. |
| accuse | 15 s | Send `accuse_open`. Open chat. End early if all Inspectors answered. | Pick a name or Walang sumingit. Chat open. |
| result | 6 s | Close chat. Score. Send `result`. | FIFO result line, Dati/Ngayon strip, rank card. Host sees top 10. |

If the Sumingit sends nothing in galaw, treat it as a bluff.

### Phase 3: Sino ang Susunod? (3 puzzles)

Each group has its own puzzle, made from its real names.

| Puzzle | Steps | Question |
| --- | --- | --- |
| P1 peek | 1 dequeue | Who is at the front now? |
| P2 rear | dequeue, enqueue X, dequeue | Who is at the rear now? |
| P3 order | dequeue, dequeue, enqueue X, enqueue Y, dequeue | What is the full order now? (4 options, 3 are computed distractors) |

| Step | Time | Host does | Players see |
| --- | --- | --- | --- |
| watch | 2.5 s | Send `puzzle_start`, then `puzzle` per group | The line |
| steps | 1.7 s each | Wait | Each step animated |
| answer | 15 s | Open chat. Collect `answer` actions. End early if all answered. | Options. Chat open. |
| result | 6 s | Close chat. Score. Send `puzzle_result`. | Right answer, rank card |

### Finale

Send `final` with the top 3. Chat stays closed. Show the individual podium on the host screen and on phones. End with the closing lines of the demo: *Lahat ng nilaro ninyo kanina ay tinatawag na queue.* and *Ang Sumingit ay ang paglabag sa FIFO. Kaya ang queue ay may dalawang pinto lang: rear para sa pasok, front para sa labas.* Then: *Pagkatapos nito, pumunta sa slide 2.* Copy the exact copy from `pila-demo.html` (search `closing`).

### Host controls

Buttons: Pause (stops the timer at the next step), Skip step, Chat on or off, Kumuha ng bagong Sumingit (new draw for the next round only), and Reset room. Keep Pause and Skip. The rest are optional (see cut list in section 10).

## 7. Scoring and rules

Put all scoring in one pure function, `lib/score.ts`. The bot test calls it directly.

### Sumingit round

WC = 15000 ms (accuse window). `t` = time from `accuse_open` to the `created_at` of the player's last accuse action (the last action wins).

| Case | Points |
| --- | --- |
| Inspector picks the right Sumingit | +100 + round(20 x max(0, 1 - t / WC)) |
| Inspector picks a wrong name or wrongly says Walang sumingit | -50 |
| Inspector gives no answer | 0 |
| Sumingit, for each Inspector in his group who is wrong or gave no answer | +50 (max +200 with 5 members) |
| Sumingit who bluffed (no cut) | Same rule. Right answer for Inspectors is then Walang sumingit (`-1`). |
| Fair round, right answer `-1` | Inspector gets the same +100 and speed bonus. A wrong name is -50. |

The Sumingit cannot answer in his own round. The app hides the accuse buttons for him and shows a waiting card.

### Puzzle

| Case | Points |
| --- | --- |
| Right answer | +150 |
| Wrong or no answer | 0 (no penalty) |

Only the first answer counts. The app locks the buttons after one tap.

### Sumingit draw

1. Before round 1, pick `fairRound` with a random number from 0 to 2.
2. In each other round, for each group pick a random member who is not in `used`. Add him to `used`.
3. Never pick the first two members of the base order of a group (the line needs room ahead of him to cut). In the demo this is `cutter index >= 2`.
4. If a group has no valid member left (very small group), allow a repeat.

### Ranking

1. Rank is individual. Sort by total score, high to low.
2. Tie-break: lower slot first. Players with the same total keep the same displayed rank (1, 2, 2, 4).
3. Compute `rk` before and after each result. `mv = prevRank - newRank` (positive means up).
4. Rank card on phone: own rank, move arrow, points to the next player, top 3. Host board: top 10 with up and down marks.

### Result text

Use the demo's FIFO result lines and the Dati/Ngayon strip. Copy them from `pila-demo.html` (functions `scoreRound` and the result renderer).

## 8. Screens

Reuse the HTML and CSS of the demo. Do not redesign. Each screen below maps to a view in `pila-demo.html`.

### Player (route `/{code}`, phone first)

| Screen | Shows | Demo source |
| --- | --- | --- |
| Join | Nickname input, Sumali button, errors (Puno na!, Sarado na) | Join card |
| Waiting | Nickname, count of players, tip text | Lobby view |
| Role | Big card: Inspector or Sumingit, 3.5 s | Role card |
| Tandaan | `LineView` with the line, shown 4 times | `LineView` |
| Galaw | Inspector: the line and a watching note. Sumingit: spot picker (tap a gap ahead of him) and Bluff button. | Galaw view |
| Accuse | Name buttons for the group plus Walang sumingit. Timer bar. Chat box. | Accuse view, `renderChat` |
| Result | FIFO result line, Dati/Ngayon strip, rank card | `rankCardHTML` |
| Puzzle | Line animation, then options. Chat box while the question is open. | Puzzle view |
| Final | Own rank and top 3 | Final view |

The chat box has an input, a Send button, and two quick chips. It closes (hidden) when `chat_toggle.on` is false. On a phone it collapses after the result.

### Host (route `/host`, shared on Teams)

| Screen | Shows |
| --- | --- |
| Lobby | Code, link, live player count (from `host_pull`), list of nicks, Simulan button (disabled below 10) |
| Round | Big timer, step name, groups with line animation, how many have answered, top 10 board with up and down marks after each result |
| Puzzle | Big timer, one example group animation, answered count, top 10 after result |
| Podium | Top 3 individual podium, then the closing lines |
| Controls bar | Pause, Skip, Chat on or off, Reset room |

The host screen never shows roles or the Sumingit before the result step, because the host shares it on Teams.

## 9. Edge cases

| Case | What happens |
| --- | --- |
| Player refreshes | The app reads `pid` and `nick` from localStorage, joins channels, and sends a `hello` action. The host sends a private `sync`. |
| Host refreshes | The app calls `host_load` and restores the snapshot. It resumes at the start of the current step. Players keep their screens. |
| Host tab goes to the background | Timers slow down. Tell the host to keep the tab in front. The Teams share window does not count as background if the tab is the shared one. |
| Player joins after lobby closed | `join_room` returns an error. The app shows Sarado na ang lobby. |
| Room has 60 players | `join_room` returns an error. The app shows Puno na! |
| Same nickname | `join_room` returns an error. The app asks for another name. |
| Two cuts from the Sumingit | The first row wins. The host ignores the next. |
| Cut from a player who is not the Sumingit | The host ignores it. |
| Accuse after the window | The host ignores it (row time is later than the window end). |
| Player answers twice | The last accuse counts. For puzzle answers, the first counts. |
| A player drops during a round | Score 0 for that round. The group still plays with 4. |
| Group has fewer than 4 active players | The engine still runs the round. The Sumingit scoring max shrinks. |
| Broadcast lost on a phone | The phone shows its last screen. At the next step it recovers. A Sync button on the player app sends `hello`. |
| Chat spam | Client limit 1 message per 4 seconds. Players send chat on the group channel directly, so the host cannot drop it. If a group floods, the host turns chat off. |
| Players on the same Wi-Fi | No effect. All traffic goes to Supabase. |
| N is not a multiple of 5 | `G = max(2, round(N/5))`. Groups have 4 to 7 members. |

## 10. 60 minute build plan

One person runs a coding agent (Claude Code or similar) with the prompt in section 14. Check each gate before you go to the next row.

| Minutes | Work | Gate (must pass) |
| --- | --- | --- |
| 0 to 5 | Make the Supabase project. Run the SQL (section 11). Make the Next.js app. Add env vars. Deploy a hello page to Vercel. | The Vercel URL opens. `server_now()` returns a number in the browser console. |
| 5 to 12 | Write `lib/supabase.ts`, `lib/clock.ts`, `lib/types.ts`, `lib/send.ts` (the send queue with pacing). | Two tabs: the host tab sends `room` event, the player tab receives it. |
| 12 to 27 | Write `lib/score.ts` and `lib/engine.ts`: lobby, 3 rounds, 3 puzzles, scoring, ranking, `host_pull` loop, `host_save`. | The engine runs a full game with fake actions in a Node script (no UI). |
| 27 to 45 | Write the player app `/{code}`: all screens, chat, rank card. Copy CSS and views from the demo. | One phone and one laptop play a full game with 2 real tabs plus bots. |
| 45 to 52 | Write the host app `/host`: lobby, round view, top 10, podium, controls. | Host screen shows every step. Teams share looks right at 1080p. |
| 52 to 60 | Run `scripts/bots.mjs` with 59 bots. Fix the first failure only. | Acceptance list in section 12 passes. |

### Cut list (use it if you are behind)

Cut from the top. Each item saves about 5 minutes.

1. Host controls except Skip.
2. `host_save` and `host_load` (a host refresh then ends the game).
3. Private `sync` (a player refresh goes back to the waiting screen).
4. Puzzle P2 and P3 (keep P1 and run it 3 times with new names).
5. Group chat (keep the rank card).
6. Animations of the top 10 board.

Do not cut: the pacing queue, the server clock, the 60 player cap, the bot test.

## 11. Setup steps and SQL

### Steps

1. Go to supabase.com and make a free project. Choose the region Southeast Asia (Singapore). Save the database password.
2. Open SQL Editor. Paste the SQL below. Run it once.
3. Open Project Settings, API. Copy the project URL and the publishable (anon) key.
4. In a terminal: `npx create-next-app@latest pila --ts --app --no-tailwind --no-eslint --no-src-dir --import-alias "@/*"` then `cd pila` and `npm i @supabase/supabase-js`.
5. Make `.env.local` with the two variables below.
6. Push the repo to GitHub. In Vercel choose Add New, Project, pick the repo. Add the same two variables. Deploy.
7. In Supabase, Realtime settings: keep **Allow public access** on (default). Do not turn on Private channels only.
8. The day before class: open the Supabase dashboard. A free project that sleeps for 7 days gets paused. Press Restore if it is paused.

```
NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<publishable key>
```

### SQL (run once)

```sql
-- Tables. RLS is on and has no policies, so the anon key cannot read or write them.
create table rooms (
  code text primary key,
  host_key text not null,
  open boolean not null default true,
  next_slot int not null default 0,
  snapshot jsonb,
  created_at timestamptz not null default now()
);
create table players (
  pid uuid primary key,
  code text not null references rooms(code) on delete cascade,
  slot int not null,
  nick text not null,
  unique (code, slot)
);
create unique index players_nick on players (code, lower(nick));
create table actions (
  id bigserial primary key,
  code text not null references rooms(code) on delete cascade,
  pid uuid not null,
  kind text not null,
  payload jsonb not null default '{}',
  created_at timestamptz not null default clock_timestamp()
);
create index actions_code_id on actions (code, id);

alter table rooms enable row level security;
alter table players enable row level security;
alter table actions enable row level security;
revoke all on rooms, players, actions from anon, authenticated;
revoke all on sequence actions_id_seq from anon, authenticated;

-- Server clock in ms.
create function server_now() returns bigint
language sql security definer set search_path = public as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint
$$;

-- Host makes a room.
create function create_room() returns json
language plpgsql security definer set search_path = public as $$
declare c text; k text; i int;
begin
  k := gen_random_uuid()::text;
  loop
    c := '';
    for i in 1..4 loop
      c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ', 1 + floor(random() * 24)::int, 1);
    end loop;
    begin
      insert into rooms (code, host_key) values (c, k);
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  return json_build_object('code', c, 'host_key', k);
end $$;

-- Player joins. Safe to call again with the same pid.
create function join_room(p_code text, p_pid uuid, p_nick text) returns int
language plpgsql security definer set search_path = public as $$
declare r rooms; s int; n text;
begin
  select * into r from rooms where code = upper(p_code) for update;
  if not found then raise exception 'no_room'; end if;
  select slot into s from players where pid = p_pid and code = r.code;
  if found then return s; end if;
  if not r.open then raise exception 'closed'; end if;
  if r.next_slot >= 60 then raise exception 'full'; end if;
  n := left(trim(p_nick), 16);
  if length(n) < 1 then raise exception 'bad_nick'; end if;
  if exists (select 1 from players where code = r.code and lower(nick) = lower(n)) then
    raise exception 'dup_nick';
  end if;
  insert into players (pid, code, slot, nick) values (p_pid, r.code, r.next_slot, n);
  update rooms set next_slot = next_slot + 1 where code = r.code;
  return r.next_slot;
end $$;

-- Player action. The pid is the secret.
create function submit_action(p_pid uuid, p_kind text, p_payload jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  select code into c from players where pid = p_pid;
  if c is null then raise exception 'no_player'; end if;
  if p_kind not in ('hello','cut','bluff','accuse','answer') then raise exception 'bad_kind'; end if;
  if length(coalesce(p_payload, '{}')::text) > 400 then raise exception 'too_big'; end if;
  insert into actions (code, pid, kind, payload) values (c, p_pid, p_kind, coalesce(p_payload, '{}'));
end $$;

-- Host functions. Each one checks host_key.
create function close_lobby(p_code text, p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update rooms set open = false where code = upper(p_code) and host_key = p_key;
  if not found then raise exception 'bad_key'; end if;
end $$;

create function host_pull(p_code text, p_key text, p_after bigint) returns json
language plpgsql security definer set search_path = public as $$
declare r rooms;
begin
  select * into r from rooms where code = upper(p_code) and host_key = p_key;
  if not found then raise exception 'bad_key'; end if;
  return json_build_object(
    'now', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'players', coalesce((select json_agg(json_build_object('pid', pid, 'slot', slot, 'nick', nick) order by slot)
                         from players where code = r.code), '[]'::json),
    'actions', coalesce((select json_agg(json_build_object('id', id, 'pid', pid, 'kind', kind, 'payload', payload,
                           't', (extract(epoch from created_at) * 1000)::bigint) order by id)
                         from actions where code = r.code and id > p_after), '[]'::json)
  );
end $$;

create function host_save(p_code text, p_key text, p_snap jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update rooms set snapshot = p_snap where code = upper(p_code) and host_key = p_key;
  if not found then raise exception 'bad_key'; end if;
end $$;

create function host_load(p_code text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb;
begin
  select snapshot into s from rooms where code = upper(p_code) and host_key = p_key;
  if not found then raise exception 'bad_key'; end if;
  return s;
end $$;

grant execute on function server_now(), create_room(), join_room(text, uuid, text),
  submit_action(uuid, text, jsonb), close_lobby(text, text), host_pull(text, text, bigint),
  host_save(text, text, jsonb), host_load(text, text) to anon;
```

Note: `host_pull` gives the action time as `t` in ms (database clock). In section 5, `ActionRow.created_at` is this `t` as a number. Use `t` for the scoring time.

## 12. Test plan and acceptance

### Bot test (`scripts/bots.mjs`)

The host tab runs the real engine. The script makes 59 bots in Node with `@supabase/supabase-js`. Run: `node scripts/bots.mjs <CODE> 59`. Use `/host?fast=1` to run all timers at 40 percent speed (set a `SPEED` constant in `lib/clock.ts`).

Each bot does this:

1. Call `join_room` with a random pid and the name `bot1` to `bot59`. Wait a random 0 to 2 seconds before joining channels.
2. Join `room`, `p-{pid}` and, after `you`, the `grp` channel.
3. On `role` = `S`: after 1 to 3 seconds send `cut` with a random spot (or `bluff` 30 percent of the time).
4. On `accuse_open`: after a random 1 to 12 seconds send `accuse` with a random name (use `nicks` from `start`).
5. On `puzzle` (group event): after a random 1 to 12 seconds send `answer` with a random option.
6. During chat windows send one chat message every 4 seconds.
7. Bot 1 logs every received event with a timestamp. At the end it prints: events per second (peak, average), number of `CHANNEL_ERROR` or `CLOSED` states, and the last `final` payload.

### Acceptance list

| # | Check | Pass when |
| --- | --- | --- |
| 1 | 60 clients (59 bots + 1 phone) joined | Players count = 60 on the host lobby |
| 2 | 61st client | Shows Puno na! |
| 3 | Full game | 3 rounds and 3 puzzles end and `final` arrives |
| 4 | Peak load | Peak received events per second at bot 1 is under 100 |
| 5 | No drops | Zero `CHANNEL_ERROR` and no `tenant_events` error in the Supabase Realtime logs |
| 6 | Secrecy | In the browser network tab of a phone, no message before the result has the Sumingit slot or a puzzle answer |
| 7 | Fair round | In the fair round, `Walang sumingit` scores +100 and a name scores -50 |
| 8 | No repeat | No slot is the Sumingit twice across rounds |
| 9 | Refresh | A player refresh returns to the right screen. A host refresh resumes the game. |
| 10 | Teams share | Host screen is readable at 1080p share. No text under 18 px. |

### Unit tests (quick, run in Node)

Test `lib/score.ts` with five cases: right fast answer (+120), right at the limit (+100), wrong (-50), no answer (0), Sumingit with 2 fooled (+100). Test the ranking with a tie.

## 13. Risks and v2 hardening

| Risk | Effect | Fix now | Fix in v2 |
| --- | --- | --- | --- |
| Host browser closes or sleeps | Game stops | Keep the host tab open and in front. Turn off sleep. `host_load` restores it. | Move the engine to an Edge Function with a timer |
| Free tier event limit hit | Dropped events, phones freeze | Pacing rules (section 4). Bot test. | Paid plan for one day (about 25 USD per month, cancel after) |
| Supabase project paused | Nobody can join | Open the dashboard the day before | Paid plan |
| A student reads other groups' data with devtools | Sees other group lines and chat | Accepted. Roles and answers are not on the wire before the result. | Anonymous auth plus private channels with RLS |
| A student guesses a `pid` | Can act as another player | `pid` is a random UUID, only the owner and host know it | Signed tokens from an Edge Function |
| Student phone in the background | Misses events | Sync button sends `hello` | None needed |
| Teams share lag | Host screen is late for viewers | Players do not use the host screen for play | None needed |
| Class has fewer than 10 players | Cannot start | Lower the minimum to 6 in `engine.ts` | None needed |

### v2 ideas

1. Engine in a Supabase Edge Function (no host tab needed).
2. Encrypted privates (WebCrypto ECDH) so a Realtime log shows no roles.
3. Anonymous auth and private channels with RLS.
4. Voice rooms with a separate service (the free plan of a voice product), one room per group.

## 14. Prompt for the coding agent

Put `pila-demo.html` in the repo as `reference/pila-demo.html`. Save this spec as `SPEC.md`. Then paste the prompt below.

```
Build "Pila" from SPEC.md. Use reference/pila-demo.html as the source of all UI, CSS, Taglish copy and game logic. Do not redesign.

Rules:
- Follow SPEC.md sections 3 to 9 exactly: architecture, protocol, types, flow, scoring, screens, edge cases.
- Stack: Next.js 15 App Router, TypeScript, client components only, @supabase/supabase-js. No other runtime dependency. No Tailwind. No auth. No Edge Functions.
- The game engine runs in the host browser (lib/engine.ts, no React). Players only send actions with the RPCs in section 11 and listen to Broadcast.
- Follow the pacing rules in section 4. All sends go through lib/send.ts.
- Time comes from lib/clock.ts (server offset). Support ?fast=1 on /host.
- Do the work in the order of the table in section 10. Stop at each gate and show me the result.
- If you are behind, use the cut list in section 10. Do not cut the pacing queue, the server clock, or the 60 player cap.
- Write scripts/bots.mjs as in section 12.
- Ask me only for the two Supabase env values. Make every other decision yourself and list them at the end.
```

When the agent finishes, run the acceptance list in section 12.
