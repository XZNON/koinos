/** Pure helpers for the closed-by-default Activity row at the bottom of the room chat (#132). */

export interface ActivityStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** One key per room: the open/closed choice lasts for the browser session only. */
export function activityKey(roomId: string): string {
  return `koinos.activity-open.${roomId}`;
}

/** Closed unless the person opened it earlier in this session. Storage failures mean closed. */
export function readActivityOpen(store: ActivityStore | null, roomId: string): boolean {
  try {
    return store?.getItem(activityKey(roomId)) === '1';
  } catch {
    return false;
  }
}

export function writeActivityOpen(
  store: ActivityStore | null,
  roomId: string,
  open: boolean,
): void {
  try {
    store?.setItem(activityKey(roomId), open ? '1' : '0');
  } catch {
    // Private mode or a full quota: the row still works, it just is not remembered.
  }
}

/** The closed row shows the number of lines and the time of the newest one. */
export function summarizeActivity(lines: ReadonlyArray<{ at: string }>): {
  count: number;
  newestAt: string | null;
} {
  let newest: string | null = null;
  let newestMs = -Infinity;
  for (const { at } of lines) {
    const ms = Date.parse(at);
    if (ms > newestMs) {
      newestMs = ms;
      newest = at;
    }
  }
  return { count: lines.length, newestAt: newest };
}
