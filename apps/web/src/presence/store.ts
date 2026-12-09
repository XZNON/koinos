import { PRESENCE_WINDOW_MS } from '@koinos/contracts';

/**
 * Presence lives only in this process's memory (06, 02: one `web` process). It is never persisted,
 * so a fresh process starts empty. Entries older than the window are pruned on every write, which
 * keeps the map bounded by the number of principals active in the last 30 seconds.
 */
export class PresenceStore {
  private readonly rooms = new Map<string, Map<string, number>>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly windowMs: number = PRESENCE_WINDOW_MS,
  ) {}

  /** Records a heartbeat of `principalId` in `roomId`. */
  beat(roomId: string, principalId: string): void {
    const at = this.now();
    this.prune(at);
    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Map();
      this.rooms.set(roomId, room);
    }
    room.set(principalId, at);
  }

  /** Principals whose last heartbeat in the room is inside the window. */
  present(roomId: string): string[] {
    const cutoff = this.now() - this.windowMs;
    const room = this.rooms.get(roomId);
    if (!room) return [];
    return [...room].filter(([, at]) => at > cutoff).map(([id]) => id);
  }

  /** Number of tracked (room, principal) entries, for the bound test. */
  size(): number {
    let n = 0;
    for (const room of this.rooms.values()) n += room.size;
    return n;
  }

  private prune(at: number): void {
    const cutoff = at - this.windowMs;
    for (const [roomId, room] of this.rooms) {
      for (const [principalId, seen] of room) if (seen <= cutoff) room.delete(principalId);
      if (room.size === 0) this.rooms.delete(roomId);
    }
  }
}
