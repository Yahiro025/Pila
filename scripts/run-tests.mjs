import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

function listTestFiles(dir) {
  let out = [];
  let entries = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) out = out.concat(listTestFiles(p));
    else if (e.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

function main() {
  const root = process.cwd();
  const testsDir = join(root, 'tests');
  let files = listTestFiles(testsDir).sort();
  const args = process.argv.slice(2);
  if (args.length > 0) {
    const resolved = [];
    for (const a of args) {
      const abs = resolve(root, a);
      try {
        const st = statSync(abs);
        if (st.isFile()) {
          resolved.push(abs);
          continue;
        }
      } catch {
        // fall through to substring match
      }
      for (const f of files) {
        if (f.replaceAll('\\', '/').includes(a.replaceAll('\\', '/'))) resolved.push(f);
      }
    }
    files = [...new Set(resolved)].sort();
  }
  if (files.length === 0) {
    console.error('run-tests: no test files match');
    process.exit(1);
  }
  const child = spawn(process.execPath, ['--import', 'tsx', '--test', ...files], { stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 1));
  child.on('error', (err) => {
    console.error(err);
    process.exit(1);
  });
}

main();
