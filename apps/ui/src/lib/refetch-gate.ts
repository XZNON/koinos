/**
 * Turns "something changed" signals into reads. A signal that arrives before the first load has
 * finished is remembered and read once the load is done, so a committed message is never lost to
 * the race between the feed and the first GET.
 */
export function createRefetchGate(refetch: () => void) {
  let ready = false;
  let missed = false;
  return {
    setReady(next: boolean) {
      ready = next;
      if (ready && missed) {
        missed = false;
        refetch();
      }
    },
    signal() {
      if (ready) refetch();
      else missed = true;
    },
  };
}
