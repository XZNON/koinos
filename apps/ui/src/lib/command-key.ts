import { v7 } from 'uuid';

/**
 * One `commandKey` per user action (INV-24). The same key is returned while the same payload is
 * retried; `complete()` after a success, or a changed payload, starts a new action.
 */
export function createCommandKeys(generate: () => string = () => v7()) {
  let key: string | null = null;
  let payload: string | null = null;
  return {
    keyFor(next: string): string {
      if (key === null || payload !== next) {
        key = generate();
        payload = next;
      }
      return key;
    },
    complete(): void {
      key = null;
      payload = null;
    },
  };
}
export type CommandKeys = ReturnType<typeof createCommandKeys>;
