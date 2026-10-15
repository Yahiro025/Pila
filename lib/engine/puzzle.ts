import type { Driver } from '../contracts';

export const puzzleDriver: Driver = {
  enter: async () => { throw new Error('not implemented: Task 2.3'); },
  onAction: () => { throw new Error('not implemented: Task 2.3'); },
  tick: async () => { throw new Error('not implemented: Task 2.3'); },
  skip: () => { throw new Error('not implemented: Task 2.3'); },
};
