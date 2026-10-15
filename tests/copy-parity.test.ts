import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEMO_STRINGS,
  NEW_STRINGS,
  STEP_TAG,
  roleCard,
  galawText,
  accuseText,
  roundTitle,
  resultLog,
  resultReveal,
  ruleLine,
  fifoLines,
  rankGapText,
  moveLabel,
  pzResultTitle,
  chatQuick,
  chatHeaderPreview,
  SYS,
  joinErrorCard,
  hostFeed,
  roundBannerText,
  PUZZLE_BANNER,
  RANK_BOARD,
  waitingCard,
  FINAL,
} from '../lib/copy';

const html = readFileSync(new URL('../reference/pila-demo.html', import.meta.url), 'utf8');

test('every DEMO_STRINGS entry occurs verbatim in the demo', () => {
  for (const s of DEMO_STRINGS) {
    assert.ok(html.includes(s), `missing demo string: ${JSON.stringify(s)}`);
  }
});

test('no NEW_STRINGS value occurs in the demo', () => {
  for (const [k, v] of Object.entries(NEW_STRINGS)) {
    assert.ok(!html.includes(v), `new string leaks into demo: ${k} ${JSON.stringify(v)}`);
  }
});

test('FINAL.host equals the three spec closing lines', () => {
  assert.deepEqual(FINAL.host, [
    'Lahat ng nilaro ninyo kanina ay tinatawag na queue.',
    'Ang Sumingit ay ang paglabag sa FIFO. Kaya ang queue ay may dalawang pinto lang: rear para sa pasok, front para sa labas.',
    'Pagkatapos nito, pumunta sa slide 2.',
  ]);
});

test('FINAL.player contains the demo-731 wording', () => {
  const noTop = FINAL.player(false).join(' ');
  const top = FINAL.player(true).join(' ');
  assert.ok(noTop.includes('Lahat ng nilaro mo kanina ay tinatawag na queue.'));
  assert.ok(noTop.includes('Ang Sumingit ay ang paglabag sa FIFO. Kaya ang queue ay may dalawang pinto lang: rear para sa pasok, front para sa labas.'));
  assert.ok(!noTop.includes('Nasa top 3 ka!'));
  assert.ok(top.includes('Nasa top 3 ka!'));
  assert.ok(top.includes('Lahat ng nilaro mo kanina ay tinatawag na queue.'));
});

test('STEP_TAG matches the demo tags', () => {
  assert.equal(STEP_TAG.role, 'Hanapin ang Sumingit');
  assert.equal(STEP_TAG.tandaan(3), 'Tandaan ang pila · 3');
  assert.equal(STEP_TAG.galaw, 'Galaw ng Sumingit');
  assert.equal(STEP_TAG.accuse, 'Usapan at sagot');
  assert.equal(STEP_TAG.result, 'Resulta');
  assert.equal(STEP_TAG.watch, 'Panoorin ang pila');
  assert.equal(STEP_TAG.answer, 'Sagutin ito');
});

test('roleCard matches demo 697', () => {
  const insp = roleCard('I', ['A', 'B']);
  assert.equal(insp.kicker, 'Role mo');
  assert.equal(insp.title, 'INSPECTOR');
  assert.equal(insp.body, 'Isa sa grupo mo ang Sumingit. Baka magsinungaling siya sa chat. Isang sagot lang bawat round.');
  assert.equal(insp.mates, 'Kagrupo mo: A, B');
  const cut = roleCard('S', ['A']);
  assert.equal(cut.kicker, 'Lihim na role mo');
  assert.equal(cut.title, 'SUMINGIT');
  assert.equal(cut.body, 'Sumingit ng isang beses, o mag-bluff. Puwede mong tulungan ang grupo mo, o linlangin sila para manalo sa sarili mong board.');
  assert.equal(cut.mates, 'Kagrupo mo: A');
});

test('galawText matches demo 509/514/702/705/707', () => {
  assert.deepEqual(galawText({ role: 'S', done: 'cut' }), {
    heading: 'Nakasingit ka!',
    note: 'Hintayin kung mahuhuli ka.',
  });
  assert.deepEqual(galawText({ role: 'S', done: 'bluff' }), {
    heading: 'Nag-bluff ka',
    note: 'Walang gagalaw sa pila. Hintayin ang usapan.',
  });
  assert.deepEqual(galawText({ role: 'S', done: null }), {
    heading: 'Saan ka sisingit?',
    note: 'Pumili ng pwesto. Isang beses lang. Ang nasa harap mo lang ang puwede.',
  });
  assert.deepEqual(galawText({ role: 'I', done: null }), {
    heading: 'Panoorin ang pila',
    note: 'Baka may sumingit. Malapit nang magbukas ang sagot.',
  });
});

test('accuseText matches demo 710-712', () => {
  assert.deepEqual(accuseText({ role: 'S', answered: false, answeredCount: 2, of: 4 }), {
    heading: 'Hintayin ang mga Inspector',
    hint: 'Sumagot na: 2 / 4. Bukas ang chat. Puwede kang tumulong sa grupo mo, o linlangin sila. Ikaw ang pipili.',
  });
  assert.deepEqual(accuseText({ role: 'I', answered: true, answeredCount: 3, of: 4 }), {
    heading: 'Naipadala na ✓',
    hint: 'Sumagot na: 3 / 4',
  });
  assert.deepEqual(accuseText({ role: 'I', answered: false, answeredCount: 1, of: 4 }), {
    heading: 'Sino ang Sumingit?',
    hint: 'Pataas dapat ang ticket mula front hanggang rear. Isang sagot lang.',
  });
});

test('roundTitle matches demo 717', () => {
  assert.equal(roundTitle({ insp: true, right: true, answered: true, cut: true, wrong: 0 }), 'Tama!');
  assert.equal(roundTitle({ insp: true, right: false, answered: true, cut: true, wrong: 1 }), 'Mali.');
  assert.equal(roundTitle({ insp: true, right: false, answered: false, cut: true, wrong: 1 }), 'Walang sagot.');
  assert.equal(roundTitle({ insp: false, right: false, answered: false, cut: true, wrong: 2 }), 'May nalinlang ka!');
  assert.equal(roundTitle({ insp: false, right: false, answered: false, cut: true, wrong: 0 }), 'Nahuli ka ng lahat.');
  assert.equal(roundTitle({ insp: false, right: false, answered: false, cut: false, wrong: 1 }), 'Epektibo ang bluff!');
  assert.equal(roundTitle({ insp: false, right: false, answered: false, cut: false, wrong: 0 }), 'Walang naniwala.');
});

test('resultLog matches demo award wording', () => {
  assert.equal(resultLog({ insp: true, d: 120 }), '+120 tamang sagot');
  assert.equal(resultLog({ insp: true, d: -50 }), '−50 maling sagot');
  assert.equal(resultLog({ insp: true, d: 0 }), 'walang sagot');
  assert.equal(resultLog({ insp: false, d: 100, fooled: 2 }), '+100 2 Inspector ang nalinlang');
  assert.equal(resultLog({ insp: false, d: 0, fooled: 0 }), 'Walang puntos sa round na ito.');
});

test('resultReveal matches demo 718', () => {
  assert.deepEqual(resultReveal({ fair: true, cut: false, iAmSumingit: false, sumingitName: 'X', right: 3, of: 4 }), [
    'Patas na round. Walang Sumingit. Tama: 3 / 4.',
    'Walang gumalaw sa pila. Walang Sumingit sa round na ito.',
  ]);
  assert.deepEqual(resultReveal({ fair: false, cut: true, iAmSumingit: false, sumingitName: 'Rey', right: 2, of: 4 }), [
    'Ang Sumingit ay si Rey. Tama: 2 / 4.',
  ]);
  assert.deepEqual(resultReveal({ fair: false, cut: true, iAmSumingit: true, sumingitName: 'Ikaw', right: 1, of: 4 }), [
    'Ikaw ang Sumingit. Tama: 1 / 4.',
  ]);
  assert.deepEqual(resultReveal({ fair: false, cut: false, iAmSumingit: false, sumingitName: 'Rey', right: 3, of: 4 }), [
    'Ang Sumingit ay si Rey. Tama: 3 / 4.',
    'Walang gumalaw sa pila. Nag-bluff si Rey.',
  ]);
});

test('ruleLine matches demo 714', () => {
  assert.equal(ruleLine(true), 'Sa totoong queue, bawal iyan. Sa rear lang ang pasok, sa front lang ang labas.');
  assert.equal(ruleLine(false), 'Walang lumabag. Maayos ang pila at FIFO ang sinunod.');
});

test('fifoLines lists the complete FIFO at once (D18)', () => {
  assert.deepEqual(fifoLines({ cut: true, cutterName: 'Rey', frontName: 'Migo' }), [
    '1. Bumalik ang Sumingit sa tamang pwesto.',
    '2. Dequeue: ang nasa front (Migo) ang unang lumabas.',
    '3. Enqueue: ang bagong dating ay sa rear pumasok.',
    'Ito ang FIFO: una sa pila, una sa labas.',
  ]);
  assert.deepEqual(fifoLines({ cut: false, cutterName: 'Rey', frontName: 'Migo' }), [
    '1. Dequeue: ang nasa front (Migo) ang unang lumabas.',
    '2. Enqueue: ang bagong dating ay sa rear pumasok.',
    'Ito ang FIFO: una sa pila, una sa labas.',
  ]);
});

test('rankGapText matches demo 412', () => {
  assert.equal(rankGapText({ lead: true, by: 100, name: 'Bea' }), 'Ikaw ang nangunguna. Lamang ng 100 pts kay Bea.');
  assert.equal(rankGapText({ lead: false, by: 0, name: 'Bea', rank: 2 }), 'Kapantay mo si Bea (#2). Isang tamang sagot pa para umakyat.');
  assert.equal(rankGapText({ lead: false, by: 50, name: 'Bea', rank: 2 }), '50 pts na lang para maabot si Bea (#2).');
});

test('moveLabel matches demo 410', () => {
  assert.equal(moveLabel(2), '▲ 2');
  assert.equal(moveLabel(-3), '▼ 3');
  assert.equal(moveLabel(0), 'walang galaw');
});

test('pzResultTitle matches demo 727', () => {
  assert.equal(pzResultTitle({ ok: true, none: false }), 'Tama!');
  assert.equal(pzResultTitle({ ok: false, none: true }), 'Naubusan ng oras.');
  assert.equal(pzResultTitle({ ok: false, none: false }), 'Mali.');
});

test('chatQuick matches demo 428-431', () => {
  assert.deepEqual(chatQuick({ phase: 'round', mates: ['A', 'B'] }), [
    'Si A yata',
    'Si B yata',
    'Parang walang sumingit',
    'Hindi ako sure',
  ]);
  assert.deepEqual(chatQuick({ phase: 'puzzle', mates: ['A'] }), [
    'Sagot ko: 1',
    'Sagot ko: 2',
    'Sagot ko: 3',
    'Sagot ko: 4',
    'Hindi ako sure',
  ]);
});

test('chatHeaderPreview matches demo 439', () => {
  assert.equal(chatHeaderPreview({ hostOn: false, live: false }), 'Pinatay ng host');
  assert.equal(chatHeaderPreview({ hostOn: true, live: true }), 'Bukas na. Mag-usap kayo');
  assert.equal(chatHeaderPreview({ hostOn: true, live: true, last: { n: 'Migo', t: 'hello' } }), 'Migo: hello');
  assert.equal(chatHeaderPreview({ hostOn: true, live: false }), 'Sarado muna. Bubukas sa usapan');
});

test('SYS matches D42', () => {
  assert.equal(SYS.round(2, 'Taho'), 'Round 2 · Grupo Taho');
  assert.equal(SYS.chatOpen, 'Bukas ang chat. 15 segundo.');
  assert.equal(SYS.puzzle(1), 'Puzzle 1 / 3');
  assert.equal(SYS.hostOn, 'Binuksan ng host ang chat.');
  assert.equal(SYS.hostOff, 'Pinatay ng host ang chat.');
});

test('joinErrorCard full matches demo 686', () => {
  const full = joinErrorCard('full');
  assert.equal(full.title, 'Puno na!');
  assert.equal(full.body, '60 / 60 na ang pila.');
  assert.equal(full.hint, 'Tinatawag itong overflow: wala nang lugar sa rear. Hintayin ang susunod na game.');
  const closed = joinErrorCard('closed');
  assert.equal(closed.title, 'Sarado na ang lobby');
  assert.ok((closed.body ?? '').length > 0);
});

test('hostFeed returns demo feed lines', () => {
  assert.equal(hostFeed('role'), 'Binibigyan ng lihim na role ang bawat player.');
  assert.equal(hostFeed('tandaan'), 'Tandaan ang pila ng grupo mo.');
  assert.equal(hostFeed('galaw'), 'Isang galaw lang ang puwede sa round na ito.');
  assert.equal(hostFeed('result'), 'Resulta ng round.');
  assert.equal(hostFeed('watch'), 'Bawat grupo ay may sariling puzzle mula sa sarili nilang pila.');
  assert.equal(hostFeed('join'), 'Bawat sali ay enqueue sa rear ng sariling pila ng grupo. Kaliwa ang front.');
});

test('roundBannerText matches demo 584', () => {
  const fair = roundBannerText({ fair: true, group: 'Taho', sumingit: '', cut: false, right: 3, of: 4 });
  assert.equal(fair.title, 'Patas na round: walang Sumingit sa grupo Taho');
  assert.equal(fair.body, 'Tama: 3 / 4');
  assert.equal(fair.good, true);
  const cut = roundBannerText({ fair: false, group: 'Taho', sumingit: 'Rey', cut: true, right: 1, of: 4 });
  assert.equal(cut.title, 'Ang Sumingit sa grupo Taho: Rey');
  assert.equal(cut.body, 'Sumingit siya. Tama: 1 / 4');
  assert.equal(cut.good, false);
  const bluff = roundBannerText({ fair: false, group: 'Taho', sumingit: 'Rey', cut: false, right: 0, of: 4 });
  assert.equal(bluff.body, 'Nag-bluff siya. Walang sumingit. Tama: 0 / 4');
});

test('PUZZLE_BANNER matches demo 659', () => {
  assert.deepEqual(PUZZLE_BANNER, {
    title: 'Tapos na ang puzzle',
    body: 'Tingnan ang bagong ranking ng mga player sa ibaba.',
  });
});

test('joinErrorCard covers every PlayerState.joinError code (reviewer gap)', () => {
  const codes = ['dup_nick', 'bad_nick', 'no_room', 'network'] as const;
  for (const code of codes) {
    const card = joinErrorCard(code);
    assert.ok(card.title.length > 0, `empty title for ${code}`);
  }
});

test('waitingCard matches demo 690', () => {
  assert.deepEqual(waitingCard({ group: 'Halo-halo', pos: 3 }), {
    label: 'Pwesto mo sa Grupo Halo-halo',
    big: '#3',
    ahead: '2 ang nauuna sa iyo sa grupo',
  });
  assert.deepEqual(waitingCard({ group: 'Taho', pos: 1 }), {
    label: 'Pwesto mo sa Grupo Taho',
    big: '#1',
    ahead: '0 ang nauuna sa iyo sa grupo',
  });
});

test('RANK_BOARD matches demo 391 and demo 405', () => {
  assert.equal(RANK_BOARD.before, 'Ranking ng mga player');
  assert.equal(RANK_BOARD.after('Round 2'), 'Ranking pagkatapos ng Round 2');
  assert.equal(RANK_BOARD.after('Puzzle 3'), 'Ranking pagkatapos ng Puzzle 3');
});

test('the lobby start button label is new copy (D24)', () => {
  assert.equal(NEW_STRINGS['hostStartLabel'], 'Simulan');
  assert.ok(!html.includes('Simulan'), 'hostStartLabel must stay outside the demo');
  assert.equal(hostFeed('join'), 'Bawat sali ay enqueue sa rear ng sariling pila ng grupo. Kaliwa ang front.');
});
