import type { HoldDto } from '@koinos/contracts';
import { attribute } from '../../lib/attribution.js';

export type HoldButtonId = 'mark_ready' | 'backup_clear' | 'override_stale' | 'grant_clearance';

export interface HoldButton {
  id: HoldButtonId;
  label: string;
  /** Needs a written reason before it can be submitted (D14). */
  needsReason: boolean;
}

export interface HoldRow {
  holdId: string;
  kind: HoldDto['kind'];
  text: string;
  buttons: HoldButton[];
}

/** Only buttons the server's `hold.viewer` flags allow; the client never infers authority (D14). */
function buttonsOf(hold: HoldDto): HoldButton[] {
  const out: HoldButton[] = [];
  if (hold.kind === 'editorial' && hold.viewer.canMarkReady)
    out.push({ id: 'mark_ready', label: 'Mark ready', needsReason: false });
  if (hold.kind === 'editorial' && hold.viewer.canBackupClear)
    out.push({ id: 'backup_clear', label: 'Clear as backup…', needsReason: true });
  if (hold.kind === 'stale' && hold.viewer.canOverrideStale)
    out.push({ id: 'override_stale', label: 'Override…', needsReason: true });
  if (hold.kind === 'clearance' && hold.viewer.canGrantClearance)
    out.push({ id: 'grant_clearance', label: 'Grant clearance', needsReason: false });
  return out;
}

function textOf(hold: HoldDto): string {
  switch (hold.kind) {
    case 'editorial':
      return `Paused by ${attribute(hold.placedBy).name} · ${hold.reason}`;
    case 'stale': {
      const d = hold.decisionRevision;
      return d
        ? `Stale: based on ${d.key} v${d.revNo}, current v${d.headRevNo}`
        : `Stale: ${hold.reason}`;
    }
    case 'clearance':
      return hold.publication
        ? `Guest clearance needed from ${hold.publication.sourceRoomName}`
        : `Guest clearance needed: ${hold.reason}`;
  }
}

/** One row per active hold, in the order the server sent them. */
export function holdRows(holds: readonly HoldDto[]): HoldRow[] {
  return holds
    .filter((h) => h.state === 'active')
    .map((h) => ({ holdId: h.id, kind: h.kind, text: textOf(h), buttons: buttonsOf(h) }));
}

/** The reason dialog's submit stays disabled until the reason has a visible character. */
export const reasonReady = (reason: string): boolean => reason.trim().length > 0;
