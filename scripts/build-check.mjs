import { spawnSync } from 'node:child_process';

if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co';
}
if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'placeholder';
}

const r = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', shell: true, env: process.env });
process.exit(r.status ?? 1);
