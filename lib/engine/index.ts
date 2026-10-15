import type { Driver, Engine, EngineDeps, HostView } from '../contracts';
import type { EvSync } from '../protocol';
import type { HostState, Slot } from '../types';
import { roundDriver } from './round';
import { puzzleDriver } from './puzzle';
import { finalDriver } from './final';

export interface Drivers { round: Driver; puzzle: Driver; final: Driver }

export function defaultDrivers(): Drivers {
  return { round: roundDriver, puzzle: puzzleDriver, final: finalDriver };
}

export function createEngine(_deps: EngineDeps, _restored?: HostState, _drivers?: Drivers): Engine {
  throw new Error('not implemented: Task 2.1');
}

export function initialState(_code: string, _hostKey: string, _speed: number): HostState {
  throw new Error('not implemented: Task 2.1');
}

export function serializeState(_st: HostState): string {
  throw new Error('not implemented: Task 2.1');
}

export function restoreState(_json: string): HostState {
  throw new Error('not implemented: Task 2.1');
}

export function buildSync(_st: HostState, _slot: Slot): EvSync {
  throw new Error('not implemented: Task 2.1');
}

export function buildView(_st: HostState): HostView {
  throw new Error('not implemented: Task 2.1');
}
