export const SLOT_ID_BASE = 20_000;

export interface Slot {
  n: number;
  uid: number;
  gid: number;
}

/**
 * Slot `n` of `KOINOS_WORKER_CONCURRENCY` runs as uid/gid `20000 + n` (08 §3): two live runs never
 * share a slot, and none shares the supervisor's uid.
 */
export class Slots {
  private readonly busy = new Set<number>();
  private reserved = 0;

  constructor(readonly size: number) {}

  /** The lowest free slot, or null when every slot is in use. */
  acquire(): Slot | null {
    if (this.reserved > 0) this.reserved--;
    for (let n = 0; n < this.size; n++) {
      if (!this.busy.has(n)) {
        this.busy.add(n);
        return { n, uid: SLOT_ID_BASE + n, gid: SLOT_ID_BASE + n };
      }
    }
    return null;
  }

  release(slot: Slot): void {
    this.busy.delete(slot.n);
  }

  /** Holds a slot for a run that is being claimed; the next `acquire` consumes it. False when none is free. */
  reserve(): boolean {
    if (this.free <= 0) return false;
    this.reserved++;
    return true;
  }

  cancelReservation(): void {
    if (this.reserved > 0) this.reserved--;
  }

  get free(): number {
    return this.size - this.busy.size - this.reserved;
  }
}
