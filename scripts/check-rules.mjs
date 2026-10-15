import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Walked roots (Section 1.6).
const ROOTS = ['app', 'lib', 'components', 'scripts', 'tests'];

// Trigger strings are built by concatenation so this file never
// contains the checked literals themselves.
const T_MATH_RANDOM = 'Math' + '.' + 'random(';
const T_DATE_NOW = 'Date' + '.' + 'now(';
const T_PERF_NOW = 'performance' + '.' + 'now(';
const T_SET_TIMEOUT = 'set' + 'Timeout(';
const T_SET_INTERVAL = 'set' + 'Interval(';
const T_DANGEROUS = 'dangerouslySet' + 'InnerHTML';
const T_INNER = 'inner' + 'HTML';
const T_TS_IGNORE = '@ts-' + 'ignore';
const T_TS_NOCHECK = '@ts-' + 'nocheck';
const T_SUPABASE = 'supabase' + '.' + 'co';
const T_PLACEHOLDER = 'placeholder' + '.' + 'supabase' + '.' + 'co';
const T_CONSOLE_LOG = 'console' + '.' + 'log(';
const RE_COLON_ANY = new RegExp(':' + '\\s*any' + '\\b');
const RE_AS_ANY = new RegExp('\\bas' + '\\s+any' + '\\b');
const RE_LIB_IMPORT = new RegExp(
  'from' + '\\s+' + '["\']' + '(@/' + ')?' + '(app|components)' + '/'
);
const RE_LIB_IMPORT_REL = new RegExp(
  'from' + '\\s+' + '["\']' + '\\.{1,2}/' + '[^"\']*' + '(app|components)' + '(/|["\'])'
);
const RE_JWT = new RegExp('eyJ[A-Za-z0-9_-]{10,}');

function walk(dir, out) {
  out = out || [];
  let entries = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e === 'node_modules') continue;
    const p = join(dir, e);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|mts|js|jsx|css)$/.test(e)) out.push(p);
  }
  return out;
}

const norm = (p) => p.replace(/\\/g, '/');

function inDir(p, d) {
  return p === d || p.indexOf(d + '/') === 0;
}

const PURE_NO_TIMER = new Set([
  'lib/send.ts',
  'lib/score.ts',
  'lib/rank.ts',
  'lib/rankcard.ts',
  'lib/groups.ts',
  'lib/puzzle.ts',
  'lib/player-state.ts',
  'lib/chat-rules.ts',
  'lib/copy.ts',
]);

function isEngineFile(p) {
  return inDir(p, 'lib/engine');
}

// Strip a trailing line comment, respecting single/double/backtick quotes.
function stripLineComment(ln) {
  let q = null;
  for (let i = 0; i < ln.length; i++) {
    const c = ln[i];
    if (q) {
      if (c === '\\') { i++; continue; }
      if (c === q) q = null;
    } else {
      if (c === '"' || c === "'" || c === '`') q = c;
      else if (c === '/' && ln[i + 1] === '/') return ln.slice(0, i);
    }
  }
  return ln;
}

function isCommentLine(ln) {
  const t = ln.trim();
  return t.indexOf('//') === 0 || t.indexOf('*') === 0 || t.indexOf('/*') === 0 || t.indexOf('#') === 0;
}

const violations = [];

function report(file, line, rule) {
  violations.push(file + ':' + line + ' ' + rule);
}

function checkFile(file) {
  const p = norm(file);
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return;
  }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const n = i + 1;
    const code = isCommentLine(ln) ? '' : stripLineComment(ln);
    if (code.indexOf(T_MATH_RANDOM) !== -1) {
      const allowed = p === 'lib/rng.ts' || inDir(p, 'scripts') || inDir(p, 'tests') || p.indexOf('.tmp-tools/') !== -1;
      if (!allowed) report(file, n, 'R-MATH-RANDOM');
    }
    if (code.indexOf(T_DATE_NOW) !== -1 || code.indexOf(T_PERF_NOW) !== -1) {
      const allowed = p === 'lib/clock.ts' || inDir(p, 'scripts') || inDir(p, 'tests');
      if (!allowed) report(file, n, 'R-CLOCK');
    }
    if (code.indexOf(T_SET_TIMEOUT) !== -1 || code.indexOf(T_SET_INTERVAL) !== -1) {
      if (isEngineFile(p) || PURE_NO_TIMER.has(p)) report(file, n, 'R-TIMER');
    }
    if (code.indexOf(T_DANGEROUS) !== -1 || code.indexOf(T_INNER) !== -1) {
      report(file, n, 'R-HTML');
    }
    if (code.indexOf(T_TS_IGNORE) !== -1 || code.indexOf(T_TS_NOCHECK) !== -1) {
      report(file, n, 'R-TS-DIRECTIVE');
    } else {
      if (RE_COLON_ANY.test(code)) report(file, n, 'R-COLON-ANY');
      if (RE_AS_ANY.test(code)) report(file, n, 'R-AS-ANY');
    }
    if (inDir(p, 'lib') && /^\s*import\b/.test(code)) {
      if (RE_LIB_IMPORT.test(code) || RE_LIB_IMPORT_REL.test(code)) {
        report(file, n, 'R-LIB-IMPORT');
      }
    }
    if (code.indexOf(T_CONSOLE_LOG) !== -1) {
      if (inDir(p, 'lib') || inDir(p, 'components') || inDir(p, 'app')) report(file, n, 'R-LOG');
    }
    // Full line (strings count): hardcoded host or key. The placeholder host is allowed.
    if (ln.indexOf(T_SUPABASE) !== -1 && ln.indexOf(T_PLACEHOLDER) === -1) {
      report(file, n, 'R-URL');
    }
    if (RE_JWT.test(ln)) report(file, n, 'R-KEY');
  }
}

function main() {
  const files = [];
  for (const r of ROOTS) walk(r, files);
  files.sort().forEach(checkFile);
  if (violations.length > 0) {
    for (const v of violations) console.error(v);
    process.exit(1);
  }
  console.log('rules ok (' + files.length + ' files)');
}

main();
