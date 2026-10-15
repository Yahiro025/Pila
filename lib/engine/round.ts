import type { Driver } from '../contracts';

export const roundDriver: Driver = {
  enter: async () => { throw new Error('not implemented: Task 2.2'); },
  onAction: () => { throw new Error('not implemented: Task 2.2'); },
  tick: async () => { throw new Error('not implemented: Task 2.2'); },
  skip: () => { throw new Error('not implemented: Task 2.2'); },
};
