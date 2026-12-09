import type { ComponentType } from 'react';

/** A side panel of the room screen, selected by `?panel=<id>` (10 §2). */
export interface RoomPanel {
  id: string;
  title: string;
  component: ComponentType<{ roomId: string }>;
}

// Append-only registry (11, shared-file rules): each slice adds its own panel line.
// S2c adds Members and Audit; S1 and later slices add theirs.
export const ROOM_PANELS: readonly RoomPanel[] = [];
