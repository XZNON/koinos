/** A clock tests control, for code that takes a `now()` function. */
export interface FakeClock {
  now(): Date;
  /** Moves time forward by `ms` milliseconds. */
  advance(ms: number): void;
  set(date: Date): void;
}

export function createFakeClock(start: Date = new Date('2026-01-01T00:00:00.000Z')): FakeClock {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance(ms) {
      current += ms;
    },
    set(date) {
      current = date.getTime();
    },
  };
}
