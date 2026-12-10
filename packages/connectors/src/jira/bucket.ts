/**
 * A token bucket per installation: `perSecond` requests a second (09 §3.5). `acquire` resolves when
 * the caller may send; calls queue in order. Clock and sleep are injectable for tests.
 */
export function createBucket(
  perSecond = 5,
  clock: { now: () => number; sleep: (ms: number) => Promise<void> } = {
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  },
): { acquire(installationId: string): Promise<void> } {
  const spacing = 1000 / perSecond;
  const next = new Map<string, number>();
  return {
    async acquire(installationId) {
      const now = clock.now();
      const slot = Math.max(now, next.get(installationId) ?? 0);
      next.set(installationId, slot + spacing);
      if (slot > now) await clock.sleep(slot - now);
    },
  };
}
