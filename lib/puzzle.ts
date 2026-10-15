import { shuffle } from './rng';
import type { Rng } from './rng';
import { T } from './protocol';
import type { Ask, Op, Puzzle, Slot } from './types';

export function applyOps(names: Slot[], ops: Op[]): Slot[] {
  const q = names.slice();
  for (const o of ops) {
    if (o.op === 'deq') {
      q.shift();
    } else {
      q.push(o.x);
    }
  }
  return q;
}

export function askText(ask: Ask): string {
  if (ask === 'front') return 'Sino ang susunod na tatawagin?';
  if (ask === 'rear') return 'Sino ang huli sa pila ngayon?';
  return 'Ano ang pila ngayon, mula front hanggang rear?';
}

export function puzzleTimeline(
  ev: { t0: number; dur: number; wans: number },
  opsLen: number
): { watchEnd: number; stepMs: number; answerOpen: number; answerEnd: number } {
  const sp = ev.wans / T.PUZ_ANSWER_MS;
  const stepMs = sp * T.PUZ_STEP_MS;
  // Derive the intro from the payload so persisted rooms using the old scaled format replay correctly.
  const introMs = Math.max(0, ev.dur - ev.wans - opsLen * stepMs);
  return {
    watchEnd: ev.t0 + introMs,
    stepMs,
    answerOpen: ev.t0 + ev.dur - ev.wans,
    answerEnd: ev.t0 + ev.dur,
  };
}

function nickOf(nicks: string[], slot: Slot): string {
  const n = nicks[slot];
  return n === undefined ? String(slot) : n;
}

export function explainPuzzle(
  p: { names: Slot[]; ops: Op[]; ask: Ask; opts: Slot[][] },
  nicks: string[],
  right: number
): string {
  void right;
  if (p.ask === 'front') {
    const n0 = nickOf(nicks, p.names[0] as Slot);
    const n1 = nickOf(nicks, p.names[1] as Slot);
    return 'Si ' + n0 + ' ang front kaya siya ang unang lumabas. Ang susunod na front ay si ' + n1 + '.';
  }
  if (p.ask === 'rear') {
    let x: Slot | undefined;
    for (const o of p.ops) {
      if (o.op === 'enq') {
        x = o.x;
        break;
      }
    }
    if (x === undefined) {
      const opt = p.opts[right];
      x = opt !== undefined ? (opt[0] as Slot) : (p.names[0] as Slot);
    }
    return 'Ang bagong dating ay pumapasok sa rear. Kaya si ' + nickOf(nicks, x) + ' ang huli.';
  }
  const n0 = nickOf(nicks, p.names[0] as Slot);
  const n1 = nickOf(nicks, p.names[1] as Slot);
  const xs: Slot[] = [];
  for (const o of p.ops) {
    if (o.op === 'enq') xs.push(o.x);
  }
  const xName = xs[0] !== undefined ? nickOf(nicks, xs[0]) : '';
  const yName = xs[1] !== undefined ? nickOf(nicks, xs[1]) : '';
  const fin = applyOps(p.names, p.ops);
  const list = fin.map((s) => nickOf(nicks, s)).join(', ');
  if (p.names.length === 2) {
    return (
      'Tinawag sina ' +
      n0 +
      ' at ' +
      n1 +
      ' mula sa front. Pumasok sina ' +
      xName +
      ' at ' +
      yName +
      ' sa rear. Ang unang dumating, si ' +
      xName +
      ', ang tinawag. Ang natira ay ' +
      list +
      '.'
    );
  }
  const n2 = nickOf(nicks, p.names[2] as Slot);
  return (
    'Tatlo ang tinawag mula sa front: ' +
    n0 +
    ', ' +
    n1 +
    ', ' +
    n2 +
    '. Pumasok sina ' +
    xName +
    ' at ' +
    yName +
    ' sa rear, ayon sa pagdating nila. Ang natira ay ' +
    list +
    '.'
  );
}

function eqArr(a: Slot[], b: Slot[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function hasRepeat(a: Slot[]): boolean {
  return new Set(a).size !== a.length;
}

function swapFirst(a: Slot[]): Slot[] {
  if (a.length < 2) return a.slice();
  return [a[1] as Slot, a[0] as Slot, ...a.slice(2)];
}

function swapLast(a: Slot[]): Slot[] {
  if (a.length < 2) return a.slice();
  return [...a.slice(0, a.length - 2), a[a.length - 1] as Slot, a[a.length - 2] as Slot];
}

function shuffledOutsiders(outsiders: Slot[], exclude: Slot[], rng: Rng): Slot[] {
  const filtered = outsiders.filter((o) => !exclude.includes(o));
  const base = filtered.length > 0 ? filtered : outsiders.slice();
  return shuffle(base, rng);
}

function collectSingleDistractors(pre: Array<Slot | undefined>, outsiders: Slot[], right: Slot, need: number): Slot[] {
  const out: Slot[] = [];
  for (const v of pre) {
    if (out.length >= need) break;
    if (v === undefined) continue;
    if (v === right) continue;
    if (out.includes(v)) continue;
    out.push(v);
  }
  for (const o of outsiders) {
    if (out.length >= need) break;
    if (o === right) continue;
    if (out.includes(o)) continue;
    out.push(o);
  }
  return out;
}

export function genPuzzles(a: { group: Slot[]; outsiders: Slot[]; rng: Rng }): Puzzle[] {
  const { group, outsiders, rng } = a;

  // P1: front, [deq]
  const names1 = shuffle(group, rng);
  const right1: Slot = names1[1] as Slot;
  const pre1: Array<Slot | undefined> = [
    names1[0] as Slot | undefined,
    names1[2] as Slot | undefined,
    names1[4] as Slot | undefined,
    names1[3] as Slot | undefined,
  ];
  const d1 = collectSingleDistractors(
    pre1.filter((v): v is Slot => v !== undefined),
    outsiders.slice(),
    right1,
    3
  );
  const all1 = shuffle([[right1], ...d1.map((d) => [d])], rng);
  const r1 = all1.findIndex((o) => o.length === 1 && o[0] === right1);
  const p1: Puzzle = {
    names: names1,
    ops: [{ op: 'deq' }],
    ask: 'front',
    opts: all1,
    right: r1,
  };

  // P2: rear, [deq, enq X, deq]
  const names2 = shuffle(group, rng);
  const pool2 = shuffledOutsiders(outsiders, names2, rng);
  const x2 = pool2[0] as Slot;
  const ops2: Op[] = [{ op: 'deq' }, { op: 'enq', x: x2 }, { op: 'deq' }];
  const pre2: Array<Slot | undefined> = [
    names2[4] as Slot | undefined,
    names2[1] as Slot | undefined,
    names2[2] as Slot | undefined,
    names2[3] as Slot | undefined,
    names2[0] as Slot | undefined,
  ];
  const members2 = pre2.filter((v): v is Slot => v !== undefined && v !== x2);
  // Decoy outsider Y (a second non-member, not X), taken from the same shuffled pool so no extra
  // rng draws are made. With Y present the arriving X is not the only non-member, so the rear
  // can only be told apart by watching. Without a second outsider, fall back to 3 members.
  const groupSet2 = new Set<Slot>(group);
  const decoy2 = pool2.find((o, i) => i > 0 && o !== x2 && !groupSet2.has(o));
  const d2: Slot[] =
    decoy2 !== undefined
      ? [decoy2, ...collectSingleDistractors(members2, [], x2, 2)]
      : collectSingleDistractors(members2, outsiders.filter((o) => o !== x2), x2, 3);
  const all2 = shuffle([[x2], ...d2.map((d) => [d])], rng);
  const r2 = all2.findIndex((o) => o.length === 1 && o[0] === x2);
  const p2: Puzzle = {
    names: names2,
    ops: ops2,
    ask: 'rear',
    opts: all2,
    right: r2,
  };

  // P3: order, [deq, deq, enq X, enq Y, deq]
  const names3 = shuffle(group, rng);
  const pool3 = shuffledOutsiders(outsiders, names3, rng);
  const x3 = pool3[0] as Slot;
  const y3 = pool3[1] as Slot;
  const ops3: Op[] = [{ op: 'deq' }, { op: 'deq' }, { op: 'enq', x: x3 }, { op: 'enq', x: y3 }, { op: 'deq' }];
  const fin3 = applyOps(names3, ops3);
  const cands: Slot[][] = [];
  cands.push(swapLast(fin3));
  cands.push([y3, x3, ...fin3.slice(0, Math.max(0, fin3.length - 2))]);
  cands.push(swapFirst(fin3));
  cands.push([...fin3].reverse());
  if (fin3.length === 1 && x3 !== fin3[0]) cands.push([x3]);
  // Additional same-length candidates (n=3 fix): single-position replacements
  // using members missing from fin, then spare outsiders. Deterministic with no
  // extra rng, placed after the 4 originals (n>=4 output unchanged) and before
  // the longer fallbacks, so n=3 fills 3 same-length distractors.
  const finSet = new Set<Slot>(fin3);
  const missing = names3.filter((m) => !finSet.has(m));
  for (const m of missing) {
    for (let i = 0; i < fin3.length; i++) {
      const c = fin3.slice();
      c[i] = m;
      cands.push(c);
    }
  }
  for (const o of pool3.slice(2)) {
    for (let i = 0; i < fin3.length; i++) {
      const c = fin3.slice();
      c[i] = o;
      cands.push(c);
    }
  }
  const n2v = names3[2] as Slot | undefined;
  const n1v = names3[1] as Slot | undefined;
  const n0v = names3[0] as Slot | undefined;
  if (n2v !== undefined) cands.push([n2v, ...fin3]);
  if (n1v !== undefined) cands.push([n1v, ...fin3]);
  if (n0v !== undefined) cands.push([...fin3, n0v]);
  const distract3: Slot[][] = [];
  for (const c of cands) {
    if (distract3.length >= 3) break;
    if (fin3.length === 1 && c.length !== 1) continue;
    if (eqArr(c, fin3)) continue;
    if (hasRepeat(c)) continue;
    if (distract3.some((d) => eqArr(d, c))) continue;
    distract3.push(c);
  }
  const all3 = shuffle([fin3, ...distract3], rng);
  const r3 = all3.findIndex((o) => eqArr(o, fin3));
  const p3: Puzzle = {
    names: names3,
    ops: ops3,
    ask: 'order',
    opts: all3,
    right: r3,
  };

  return [p1, p2, p3];
}
