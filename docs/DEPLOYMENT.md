# Pila deployment record

Configured on 2026-10-15. The production app supports 4–60 players.

| Resource | Configuration |
| --- | --- |
| Player website | https://pila-ashen.vercel.app |
| Host website | https://pila-ashen.vercel.app/host |
| Git repository | https://github.com/Yahiro025/Pila |
| Production branch | `main` |
| Vercel workspace / project | `yahiro025s-projects` / `pila` |
| Vercel plan / framework / Node | Hobby / Next.js / 24.x |
| Supabase project | Pila |
| Supabase project reference | `mxahkodhtdanwyfpfhzv` |
| Supabase region / plan | Singapore (`ap-southeast-1`) / Free |
| Supabase dashboard | https://supabase.com/dashboard/project/mxahkodhtdanwyfpfhzv |

## Environment and access

The following variables exist in Vercel Production, Preview, and Development, and in the ignored local `.env.local` file:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (contains the project's public publishable key)

No database password or service-role key is included in the app. The database password is stored locally using Windows DPAPI at `%LOCALAPPDATA%\PilaDeployment\supabase-db-password.dpapi`, protected by the current Windows user's account. CLI authentication is managed by each CLI's normal credential store.

Vercel CLI 64.2.0 is installed globally. Supabase CLI 2.121.0 is available through `npx --yes supabase`; its npm package does not support a global npm install. GitHub, Vercel, and Supabase CLI sign-ins are configured on this computer. `.vercel/`, `.env*`, and `supabase/.temp/` are ignored by Git.

The schema is installed with RLS enabled on all three application tables. Realtime and public channels are enabled. The host and player use the public website without a Vercel login. GitHub is connected to Vercel for deployments from `main`.

## Validation record

- `npm run gate:3`: rules, TypeScript, 335/335 tests, full-game simulations, host font checks, and a production build passed.
- Realtime probe: room broadcast, private REST broadcast, and fallback send paths passed against the Singapore project.
- Production browser rehearsal: one browser player plus 59 bots reached final. The 61st player was rejected. Browser player and host recovered after refresh. The rehearsal exposed the startup/chat races fixed in D55/D56.
- Fixed-engine rehearsal `DXMA`: 60 real clients against Supabase, all 60 received final; aggregate Realtime peak 89/s; zero channel errors, closed channels, send errors, or host-loop errors.
- Four-player rehearsal `XWST`: all four real clients received final; aggregate Realtime peak 19/s; zero channel errors, closed channels, send errors, or host-loop errors.
- Supabase Realtime logs: the `tenant_events` search returned no results during rehearsal.

The standalone live rehearsal runs the production engine and network adapters in Node. It complements the browser rehearsal; it does not test physical phones or Teams screen sharing. See [RUNBOOK.md](RUNBOOK.md) for repeatable commands and classroom checks.
