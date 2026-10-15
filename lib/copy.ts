export const DEMO_STRINGS: readonly string[] = [
  'Hanapin ang Sumingit',
  'Tandaan ang pila · ',
  'Galaw ng Sumingit',
  'Usapan at sagot',
  'Resulta',
  'Panoorin ang pila',
  'Sagutin ito',
  'Role mo',
  'Lihim na role mo',
  'INSPECTOR',
  'SUMINGIT',
  'Isa sa grupo mo ang Sumingit. Baka magsinungaling siya sa chat. Isang sagot lang bawat round.',
  'Sumingit ng isang beses, o mag-bluff. Puwede mong tulungan ang grupo mo, o linlangin sila para manalo sa sarili mong board.',
  'Kagrupo mo: ',
  'Nakasingit ka!',
  'Nag-bluff ka',
  'Hintayin kung mahuhuli ka.',
  'Walang gagalaw sa pila. Hintayin ang usapan.',
  'Baka may sumingit. Malapit nang magbukas ang sagot.',
  'Saan ka sisingit?',
  'Pumili ng pwesto. Isang beses lang. Ang nasa harap mo lang ang puwede.',
  'Huwag sumingit (mag-bluff)',
  'Hintayin ang mga Inspector',
  'Naipadala na ✓',
  'Sino ang Sumingit?',
  'Pataas dapat ang ticket mula front hanggang rear. Isang sagot lang.',
  'Bukas ang chat. Puwede kang tumulong sa grupo mo, o linlangin sila. Ikaw ang pipili.',
  'Sumagot na: ',
  'Walang sumingit',
  'Tama!',
  'Mali.',
  'Walang sagot.',
  'May nalinlang ka!',
  'Nahuli ka ng lahat.',
  'Epektibo ang bluff!',
  'Walang naniwala.',
  'tamang sagot',
  'maling sagot',
  'walang sagot',
  'Inspector ang nalinlang',
  'Walang puntos sa round na ito.',
  'Patas na round. Walang Sumingit',
  'Ikaw ang Sumingit',
  'Ang Sumingit ay si ',
  'Tama: ',
  '. Tama: ',
  'Walang gumalaw sa pila. ',
  'Walang Sumingit sa round na ito.',
  'Nag-bluff si ',
  'Sa totoong queue, bawal iyan.',
  'Sa rear lang ang pasok, sa front lang ang labas.',
  'Walang lumabag.',
  'Maayos ang pila at FIFO ang sinunod.',
  '1. Bumalik ang Sumingit sa tamang pwesto.',
  '. Dequeue: ang nasa front (',
  ') ang unang lumabas.',
  '. Enqueue: ang bagong dating ay sa rear pumasok.',
  'Enqueue: ang bagong dating ay sa rear pumasok.',
  'Ito ang FIFO: una sa pila, una sa labas.',
  'Ikaw ang nangunguna. Lamang ng ',
  ' pts kay ',
  'Kapantay mo si ',
  'Isang tamang sagot pa para umakyat.',
  ' pts na lang para maabot si ',
  '▲ ',
  '▼ ',
  'walang galaw',
  'Naubusan ng oras.',
  'Si ',
  ' yata',
  'Parang walang sumingit',
  'Hindi ako sure',
  'Sagot ko: 1',
  'Sagot ko: 2',
  'Sagot ko: 3',
  'Sagot ko: 4',
  'Pinatay ng host',
  'Bukas na. Mag-usap kayo',
  'Sarado muna. Bubukas sa usapan',
  'Round ',
  ' · Grupo ',
  'Bukas ang chat. 15 segundo.',
  'Puzzle ',
  'Binuksan ng host ang chat.',
  'Pinatay ng host ang chat.',
  'Puno na!',
  ' na ang pila.',
  'Tinatawag itong overflow: wala nang lugar sa rear. Hintayin ang susunod na game.',
  'Patas na round: walang Sumingit sa grupo ',
  'Ang Sumingit sa grupo ',
  'Sumingit siya.',
  'Nag-bluff siya. Walang sumingit.',
  'Tapos na ang puzzle',
  'Tingnan ang bagong ranking ng mga player sa ibaba.',
  'Lahat ng nilaro ninyo kanina ay tinatawag na queue.',
  'Ang Sumingit ay ang paglabag sa FIFO. Kaya ang queue ay may dalawang pinto lang: rear para sa pasok, front para sa labas.',
  'Pagkatapos nito, pumunta sa slide 2.',
  'Nasa top 3 ka!',
  'Lahat ng nilaro mo kanina ay tinatawag na queue.',
  'Binibigyan ng lihim na role ang bawat player.',
  'Tandaan ang pila ng grupo mo.',
  'Isang galaw lang ang puwede sa round na ito.',
  'Resulta ng round.',
  'Bawat grupo ay may sariling puzzle mula sa sarili nilang pila.',
  'Bawat sali ay enqueue sa rear ng sariling pila ng grupo. Kaliwa ang front.',
  ', ',
  ': ',
  ' / ',
  ' (#',
  '.',
  'Hintayin ang host. Magsisimula ang Hanapin ang Sumingit.',
  'Pwesto mo sa Grupo ',
  ' ang nauuna sa iyo sa grupo',
  'Ikaw',
  'FRONT',
  'REAR',
  'Ranking ng mga player',
  'Ranking pagkatapos ng ',
];

export const NEW_STRINGS: Readonly<Record<string, string>> = {
  joinClosedTitle: 'Sarado na ang lobby',
  joinClosedBody: 'Nagsimula na ang laro. Hintayin ang susunod na game.',
  joinDupNickTitle: 'May kapareho nang nickname',
  joinDupNickBody: 'Pumili ng ibang nickname na walang kapareho.',
  joinNoRoomTitle: 'Walang ganitong room code',
  joinNoRoomBody: 'Tingnan ang room code sa screen ng host at subukang muli.',
  joinBadNickTitle: 'Bawal ang nickname na ito',
  joinBadNickBody: 'Gumamit ng 1 hanggang 12 na letra o numero.',
  joinNetworkTitle: 'Hindi makakonekta sa room',
  joinNetworkBody: 'Tingnan ang internet mo at subukang muli.',
  syncButton: 'I-sync ang screen ko',
  rootJoinTitle: 'Sumali bilang player',
  rootHostTitle: 'Buksan ang host screen',
  rootHint: 'Pumili kung player o host ka para magsimula.',
  hostRemindBreakout: 'Paalala ng host: buksan ang breakout room ng bawat grupo para sa boses.',
  hostRemindChat: 'Paalala ng host: ang chat ay bubukas lang sa usapan at sa puzzle.',
  hostKeepAwake: 'Panatilihing bukas at nasa harap ang tab ng host. I-disable ang sleep ng computer.',
  hostPreparing: 'Inihahanda ang host room…',
  hostLobbyTitle: 'Host · Lobby',
  hostJoinLinkLabel: 'Join link',
  hostPlayersLabel: 'Mga player',
  hostWaitingPlayers: 'Hintayin ang mga player na sumali.',
  hostMinimumPlayers: 'Kailangan ng hindi bababa sa {count} players.',
  hostStartLabel: 'Simulan',
  hostPauseLabel: 'Pause',
  hostResumeLabel: 'Ipagpatuloy',
  hostPausePendingLabel: 'Paghinto sa susunod na hakbang…',
  hostSkipLabel: 'Laktawan ang hakbang',
  hostResetLabel: 'I-reset ang room',
  hostResetConfirm: 'I-reset ang room at magsimula ng bagong game?',
  hostNetworkError: 'Hindi makakonekta sa room.',
  hostIntermissionTitle: 'Tapos na ang Sino ang sumingit',
  hostIntermissionInfo: 'Ikaw ang magpapasimula ng susunod na game kapag handa ka na.',
  hostIntermissionInstructions: 'Sa Sino ang susunod, panoorin ang pila at piliin kung sino ang susunod na tatawagin.',
  hostIntermissionStartLabel: 'Simulan ang Sino ang susunod',
  playerIntermissionWaiting: 'Tapos na ang Sino ang sumingit. Hintayin ang host na simulan ang Sino ang susunod.',
  hostNextGameLabel: 'Simulan ang susunod na laro',
  hostNextGameBanner: 'Tapos na ang Sino ang Sumingit. Handa na ang Sino ang susunod.',
  hostNextGameHint: 'Pindutin ang Simulan ang susunod na laro kapag handa na ang klase.',
};

export const STEP_TAG: {
  role: string;
  tandaan: (n: number) => string;
  galaw: string;
  accuse: string;
  result: string;
  watch: string;
  answer: string;
} = {
  role: 'Hanapin ang Sumingit',
  tandaan: (n: number): string => 'Tandaan ang pila · ' + String(n),
  galaw: 'Galaw ng Sumingit',
  accuse: 'Usapan at sagot',
  result: 'Resulta',
  watch: 'Panoorin ang pila',
  answer: 'Sagutin ito',
};

export function roleCard(
  role: 'I' | 'S',
  mates: string[],
): { kicker: string; title: string; body: string; mates: string } {
  const list: string = mates.join(', ');
  if (role === 'I') {
    return {
      kicker: 'Role mo',
      title: 'INSPECTOR',
      body: 'Isa sa grupo mo ang Sumingit. Baka magsinungaling siya sa chat. Isang sagot lang bawat round.',
      mates: 'Kagrupo mo: ' + list,
    };
  }
  return {
    kicker: 'Lihim na role mo',
    title: 'SUMINGIT',
    body: 'Sumingit ng isang beses, o mag-bluff. Puwede mong tulungan ang grupo mo, o linlangin sila para manalo sa sarili mong board.',
    mates: 'Kagrupo mo: ' + list,
  };
}

// Demo reference/pila-demo.html line 690 (the post-join waiting card):
// `Pwesto mo sa Grupo <gname>` + `#<pos>` + `<pos-1> ang nauuna sa iyo sa
// grupo`. `pos` is the player's place in his group's arrival order (1-based).
export function waitingCard(a: { group: string; pos: number }): { label: string; big: string; ahead: string } {
  return {
    label: 'Pwesto mo sa Grupo ' + a.group,
    big: '#' + String(a.pos),
    ahead: String(a.pos - 1) + ' ang nauuna sa iyo sa grupo',
  };
}

export function galawText(a: { role: 'I' | 'S'; done: 'cut' | 'bluff' | null }): {
  heading?: string;
  note: string;
} {
  if (a.role === 'I') {
    return { heading: 'Panoorin ang pila', note: 'Baka may sumingit. Malapit nang magbukas ang sagot.' };
  }
  if (a.done === 'cut') {
    return { heading: 'Nakasingit ka!', note: 'Hintayin kung mahuhuli ka.' };
  }
  if (a.done === 'bluff') {
    return { heading: 'Nag-bluff ka', note: 'Walang gagalaw sa pila. Hintayin ang usapan.' };
  }
  return {
    heading: 'Saan ka sisingit?',
    note: 'Pumili ng pwesto. Isang beses lang. Ang nasa harap mo lang ang puwede.',
  };
}

export function accuseText(a: {
  role: 'I' | 'S';
  answered: boolean;
  answeredCount: number;
  of: number;
}): { heading?: string; hint: string } {
  const count: string = 'Sumagot na: ' + String(a.answeredCount) + ' / ' + String(a.of);
  if (a.role === 'S') {
    return {
      heading: 'Hintayin ang mga Inspector',
      hint: count + '. ' + 'Bukas ang chat. Puwede kang tumulong sa grupo mo, o linlangin sila. Ikaw ang pipili.',
    };
  }
  if (a.answered) {
    return { heading: 'Naipadala na ✓', hint: count };
  }
  return {
    heading: 'Sino ang Sumingit?',
    hint: 'Pataas dapat ang ticket mula front hanggang rear. Isang sagot lang.',
  };
}

export function roundTitle(a: {
  insp: boolean;
  right: boolean;
  answered: boolean;
  cut: boolean;
  wrong: number;
}): string {
  if (a.insp) {
    if (!a.answered) {
      return 'Walang sagot.';
    }
    if (a.right) {
      return 'Tama!';
    }
    return 'Mali.';
  }
  if (a.cut) {
    if (a.wrong > 0) {
      return 'May nalinlang ka!';
    }
    return 'Nahuli ka ng lahat.';
  }
  if (a.wrong > 0) {
    return 'Epektibo ang bluff!';
  }
  return 'Walang naniwala.';
}

export function resultLog(a: { insp: boolean; d: number; fooled?: number }): string {
  if (a.insp) {
    if (a.d > 0) {
      return '+' + String(a.d) + ' tamang sagot';
    }
    if (a.d < 0) {
      return '−' + String(Math.abs(a.d)) + ' maling sagot';
    }
    return 'walang sagot';
  }
  const fooled: number = a.fooled ?? 0;
  if (fooled > 0) {
    return '+' + String(fooled * 50) + ' ' + String(fooled) + ' Inspector ang nalinlang';
  }
  return 'Walang puntos sa round na ito.';
}

export function resultReveal(a: {
  fair: boolean;
  cut: boolean;
  iAmSumingit: boolean;
  sumingitName: string;
  right: number;
  of: number;
}): string[] {
  const score: string = 'Tama: ' + String(a.right) + ' / ' + String(a.of) + '.';
  if (a.fair) {
    return [
      'Patas na round. Walang Sumingit. ' + score,
      'Walang gumalaw sa pila. ' + 'Walang Sumingit sa round na ito.',
    ];
  }
  const who: string = a.iAmSumingit ? 'Ikaw ang Sumingit' : 'Ang Sumingit ay si ' + a.sumingitName;
  const first: string = who + '. ' + score;
  if (a.cut) {
    return [first];
  }
  const bluffer: string = a.iAmSumingit ? 'Ikaw' : a.sumingitName;
  return [first, 'Walang gumalaw sa pila. ' + 'Nag-bluff si ' + bluffer + '.'];
}

export function ruleLine(cut: boolean): string {
  if (cut) {
    return 'Sa totoong queue, bawal iyan. ' + 'Sa rear lang ang pasok, sa front lang ang labas.';
  }
  return 'Walang lumabag. ' + 'Maayos ang pila at FIFO ang sinunod.';
}

export function fifoLines(a: { cut: boolean; cutterName: string; frontName: string }): string[] {
  void a.cutterName;
  const deq: string =
    'Dequeue: ang nasa front (' + a.frontName + ') ang unang lumabas.';
  const enq: string = 'Enqueue: ang bagong dating ay sa rear pumasok.';
  const fifo: string = 'Ito ang FIFO: una sa pila, una sa labas.';
  if (a.cut) {
    return [
      '1. Bumalik ang Sumingit sa tamang pwesto.',
      '2. ' + deq,
      '3. ' + enq,
      fifo,
    ];
  }
  return ['1. ' + deq, '2. ' + enq, fifo];
}

export function rankGapText(c: { lead: boolean; by: number; name: string; rank?: number }): string {
  if (c.lead) {
    return 'Ikaw ang nangunguna. Lamang ng ' + String(c.by) + ' pts kay ' + c.name + '.';
  }
  if (c.by === 0) {
    return 'Kapantay mo si ' + c.name + ' (#' + String(c.rank) + '). ' + 'Isang tamang sagot pa para umakyat.';
  }
  return String(c.by) + ' pts na lang para maabot si ' + c.name + ' (#' + String(c.rank) + ').';
}

export function moveLabel(mv: number): string {
  if (mv > 0) {
    return '▲ ' + String(mv);
  }
  if (mv < 0) {
    return '▼ ' + String(Math.abs(mv));
  }
  return 'walang galaw';
}

export function pzResultTitle(a: { ok: boolean; none: boolean }): string {
  if (a.ok) {
    return 'Tama!';
  }
  if (a.none) {
    return 'Naubusan ng oras.';
  }
  return 'Mali.';
}

export function chatQuick(a: { phase: 'round' | 'puzzle'; mates: string[] }): string[] {
  if (a.phase === 'round') {
    const named: string[] = a.mates.map((n: string): string => 'Si ' + n + ' yata');
    named.push('Parang walang sumingit');
    named.push('Hindi ako sure');
    return named;
  }
  return ['Sagot ko: 1', 'Sagot ko: 2', 'Sagot ko: 3', 'Sagot ko: 4', 'Hindi ako sure'];
}

export function chatHeaderPreview(a: {
  hostOn: boolean;
  live: boolean;
  last?: { n: string; t: string };
}): string {
  if (!a.hostOn) {
    return 'Pinatay ng host';
  }
  if (a.live) {
    if (a.last !== undefined) {
      return a.last.n + ': ' + a.last.t;
    }
    return 'Bukas na. Mag-usap kayo';
  }
  return 'Sarado muna. Bubukas sa usapan';
}

export const SYS: {
  round: (n: number, group: string) => string;
  chatOpen: string;
  puzzle: (n: number) => string;
  hostOn: string;
  hostOff: string;
} = {
  round: (n: number, group: string): string => 'Round ' + String(n) + ' · Grupo ' + group,
  chatOpen: 'Bukas ang chat. 15 segundo.',
  puzzle: (n: number): string => 'Puzzle ' + String(n) + ' / 3',
  hostOn: 'Binuksan ng host ang chat.',
  hostOff: 'Pinatay ng host ang chat.',
};

export function joinErrorCard(
  code: 'full' | 'closed' | 'dup_nick' | 'no_room' | 'bad_nick' | 'network',
): { title: string; body?: string; hint?: string } {
  if (code === 'full') {
    return {
      title: 'Puno na!',
      body: '60' + ' / ' + '60' + ' na ang pila.',
      hint: 'Tinatawag itong overflow: wala nang lugar sa rear. Hintayin ang susunod na game.',
    };
  }
  if (code === 'closed') {
    return { title: 'Sarado na ang lobby', body: 'Nagsimula na ang laro. Hintayin ang susunod na game.' };
  }
  if (code === 'dup_nick') {
    return { title: 'May kapareho nang nickname', body: 'Pumili ng ibang nickname na walang kapareho.' };
  }
  if (code === 'no_room') {
    return {
      title: 'Walang ganitong room code',
      body: 'Tingnan ang room code sa screen ng host at subukang muli.',
    };
  }
  if (code === 'bad_nick') {
    return { title: 'Bawal ang nickname na ito', body: 'Gumamit ng 1 hanggang 12 na letra o numero.' };
  }
  return { title: 'Hindi makakonekta sa room', body: 'Tingnan ang internet mo at subukang muli.' };
}

export function hostFeed(step: string): string {
  if (step === 'join') {
    return 'Bawat sali ay enqueue sa rear ng sariling pila ng grupo. Kaliwa ang front.';
  }
  if (step === 'role') {
    return 'Binibigyan ng lihim na role ang bawat player.';
  }
  if (step === 'tandaan') {
    return 'Tandaan ang pila ng grupo mo.';
  }
  if (step === 'galaw') {
    return 'Isang galaw lang ang puwede sa round na ito.';
  }
  if (step === 'accuse') {
    return 'Bukas ang chat. 15 segundo.';
  }
  if (step === 'result') {
    return 'Resulta ng round.';
  }
  if (step === 'watch') {
    return 'Bawat grupo ay may sariling puzzle mula sa sarili nilang pila.';
  }
  if (step === 'answer') {
    return 'Bukas ang chat. 15 segundo.';
  }
  return '';
}

export function roundBannerText(a: {
  fair: boolean;
  group: string;
  sumingit: string;
  cut: boolean;
  right: number;
  of: number;
}): { title: string; body: string; good: boolean } {
  const score: string = 'Tama: ' + String(a.right) + ' / ' + String(a.of);
  if (a.fair) {
    return {
      title: 'Patas na round: walang Sumingit sa grupo ' + a.group,
      body: score,
      good: a.right >= 2,
    };
  }
  const title: string = 'Ang Sumingit sa grupo ' + a.group + ': ' + a.sumingit;
  const detail: string = a.cut ? 'Sumingit siya.' : 'Nag-bluff siya. Walang sumingit.';
  return { title, body: detail + ' ' + score, good: a.right >= 2 };
}

export const PUZZLE_BANNER: { title: string; body: string } = {
  title: 'Tapos na ang puzzle',
  body: 'Tingnan ang bagong ranking ng mga player sa ibaba.',
};

// The host Top 10 label. Demo 391 starts as `Ranking ng mga player`; demo 405
// relabels it `Ranking pagkatapos ng <label>` after every result, where the
// label is `Round n` (demo 582) or `Puzzle n` (demo 658).
export const RANK_BOARD: { before: string; after: (label: string) => string } = {
  before: 'Ranking ng mga player',
  after: (label: string): string => 'Ranking pagkatapos ng ' + label,
};

export const FINAL: { host: string[]; player: (top3: boolean) => string[] } = {
  host: [
    'Lahat ng nilaro ninyo kanina ay tinatawag na queue.',
    'Ang Sumingit ay ang paglabag sa FIFO. Kaya ang queue ay may dalawang pinto lang: rear para sa pasok, front para sa labas.',
    'Pagkatapos nito, pumunta sa slide 2.',
  ],
  player: (top3: boolean): string[] => {
    const lines: string[] = [];
    if (top3) {
      lines.push('Nasa top 3 ka!');
    }
    lines.push('Lahat ng nilaro mo kanina ay tinatawag na queue.');
    lines.push('Ang Sumingit ay ang paglabag sa FIFO. Kaya ang queue ay may dalawang pinto lang: rear para sa pasok, front para sa labas.');
    return lines;
  },
};
