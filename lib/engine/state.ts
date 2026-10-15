import type { HostState } from '../types';

export function initialState(code: string, hostKey: string, speed: number): HostState {
  return {
    code,
    hostKey,
    phase: 'lobby',
    step: 'lobby',
    r: 0,
    fairRound: 0,
    used: [],
    players: [],
    groups: [],
    puzzles: [],
    score: [],
    prevRank: [],
    lastActionId: 0,
    chatOn: true,
    drawnRound: -1,
    drawnPuzzles: false,
    sentStart: false,
    stepStart: 0,
    deadline: 0,
    galawStart: 0,
    accuseOpenAt: 0,
    accuseDur: 0,
    answerOpenAt: 0,
    pzAnswers: {},
    pzAt: {},
    recentIds: [],
    pauseRequested: false,
    paused: false,
    awaitingNext: false,
    speed,
    lastResult: null,
    helloSeen: {},
    chatSeen: { self: {}, group: {} },
  };
}

function cloneState(st: HostState): HostState {
  return JSON.parse(JSON.stringify(st)) as HostState;
}

export function serializeState(st: HostState): string {
  return JSON.stringify(st);
}

export function restoreState(json: string): HostState {
  const parsed = JSON.parse(json) as HostState;
  return cloneState(parsed);
}
