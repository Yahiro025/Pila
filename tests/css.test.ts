import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const GLOBALS = join(ROOT, 'app', 'globals.css');
const PLAYER = join(ROOT, 'components', 'player', 'player.css');
const HOST = join(ROOT, 'components', 'host', 'host.css');

// Ported classes from Task 1.7 Interfaces (`.chat*` expanded).
const REQUIRED_SELECTORS: readonly string[] = [
  '.chip',
  '.chips',
  '.lane',
  '.end',
  '.pslot',
  '.plabels',
  '.ticket',
  '.mini',
  '.opts',
  '.opt',
  'kbd',
  '.result',
  '.rkcard',
  '.rkb',
  '.gt',
  '.chat',
  '.chat-h',
  '.chat-b',
  '.chat-l',
  '.chat-q',
  '.chat-f',
  '.podium',
  '.pod',
  '.banner',
  '.timer',
  '.feed',
  '.gcard',
  '.glanes',
  '.fifo',
  '.ba',
  '.rule',
  '.acc',
  '.tag',
  '.code',
  '.count',
  '.lbl',
  '.rhead',
  '.closing',
  '.msg',
  '.btn',
  '.field',
  '.hint',
  '.eyebrow',
  '.pbar',
  '.pmain',
  '.pscreen',
  '.cm',
  '.pstory',
  '.story',
  '.keyhint',
  '.mv',
];

// Demo-shell classes that must NOT be ported.
const DO_NOT_PORT: readonly string[] = [
  '.phases',
  '.phase',
  '.stage',
  '.col',
  '.explain',
  '.concepts',
  '.cgrid',
  '.cc',
  '.cols',
  '.seg',
  '.device',
  '.dbar',
  '.top',
  '.lede',
  '.ctl',
];

function classPattern(sel: string): RegExp {
  if (sel.startsWith('.')) {
    const name = sel.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('\\.' + name + '(?![A-Za-z0-9_-])');
  }
  const name = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![A-Za-z0-9_.-])' + name + '(?![A-Za-z0-9_-])');
}

function readAll(): string {
  let out = '';
  for (const f of [GLOBALS, PLAYER, HOST]) {
    assert.ok(existsSync(f), 'missing CSS file: ' + f);
    out += '\n' + readFileSync(f, 'utf8');
  }
  return out;
}

describe('css port (Task 1.7)', () => {
  it('every REQUIRED_SELECTOR appears across the three CSS files', () => {
    const all = readAll();
    for (const sel of REQUIRED_SELECTORS) {
      assert.match(all, classPattern(sel), 'missing selector ' + sel);
    }
  });

  it('host controls bar uses .hctl', () => {
    const all = readAll();
    assert.match(all, classPattern('.hctl'), 'missing selector .hctl');
  });

  it('none of the do-not-port demo-shell classes appears', () => {
    const all = readAll();
    for (const sel of DO_NOT_PORT) {
      assert.doesNotMatch(all, classPattern(sel), 'forbidden selector ' + sel + ' was ported');
    }
  });

  it('tokens exist', () => {
    assert.ok(existsSync(GLOBALS), 'missing CSS file: ' + GLOBALS);
    const g = readFileSync(GLOBALS, 'utf8');
    for (const tok of ['--accent', '--gold', '--screen', '--f-display']) {
      assert.ok(g.includes(tok), 'missing token ' + tok + ' in app/globals.css');
    }
  });

  it('every host font-size/font is plain px/rem >= 18px', () => {
    assert.ok(existsSync(HOST), 'missing CSS file: ' + HOST);
    const text = readFileSync(HOST, 'utf8');
    const lines = text.split('\n');
    const bad: string[] = [];
    lines.forEach((ln, i) => {
      const n = i + 1;
      const fs = ln.match(/font-size\s*:\s*([^;}]+)/);
      if (fs) {
        const v = fs[1].trim();
        const m = v.match(/^(\d+(\.\d+)?)(px|rem)$/);
        if (!m) {
          bad.push(HOST + ':' + n + ' font-size not plain px/rem >= 18px: ' + v);
        } else {
          const num = parseFloat(m[1]);
          const px = m[3] === 'rem' ? num * 16 : num;
          if (px < 18) bad.push(HOST + ':' + n + ' font-size < 18px: ' + v);
        }
      }
      const fh = ln.match(/(^|[{;\s])font\s*:\s*([^;}]+)/);
      if (fh) {
        const v = fh[2].trim();
        if (/clamp\s*\(|var\s*\(|\bem\b|%|\bvw\b|\bvh\b/.test(v)) {
          bad.push(HOST + ':' + n + ' font shorthand uses forbidden unit: ' + v);
        } else {
          const m = v.match(/(\d+(\.\d+)?)(px|rem)/);
          if (!m) {
            bad.push(HOST + ':' + n + ' font shorthand has no px/rem size: ' + v);
          } else {
            const num = parseFloat(m[1]);
            const px = m[3] === 'rem' ? num * 16 : num;
            if (px < 18) bad.push(HOST + ':' + n + ' font shorthand < 18px: ' + v);
          }
        }
      }
    });
    assert.deepEqual(bad, [], 'host fonts under 18px or non-px/rem:\n' + bad.join('\n'));
  });

  it('host styles are scoped under .host', () => {
    assert.ok(existsSync(HOST), 'missing CSS file: ' + HOST);
    const text = readFileSync(HOST, 'utf8');
    assert.ok(text.includes('.host'), 'components/host/host.css must scope styles under .host');
  });
});
