import type { PublicationDto } from '@koinos/contracts';

export type ReleaseVerb = 'release' | 'reject' | 'withdraw';

export interface ReleaseRow {
  id: string;
  status: string;
  /** The exact text that crosses rooms (05 Publication). */
  body: string;
  audienceRoom: string;
  citedKeys: string[];
  buttons: ReleaseVerb[];
  /** What Release sends: the pending body, byte for byte. */
  releaseBody: string;
}

function statusOf(p: PublicationDto): string {
  switch (p.state) {
    case 'pending':
      // Computed by the server at read time; Release would return `source_updated` (ruling 5 on #45).
      return p.sourceChanged ? 'Source changed since this answer' : 'Pending release';
    case 'released':
      return 'Released';
    case 'source_updated':
      return 'Source updated · re-release pending';
    default:
      return p.state;
  }
}

/** Only buttons the server's `viewer` flags allow; the client never infers authority. */
function buttonsOf(p: PublicationDto): ReleaseVerb[] {
  const out: ReleaseVerb[] = [];
  if (p.viewer.canRelease) out.push('release');
  if (p.viewer.canReject) out.push('reject');
  if (p.viewer.canWithdraw) out.push('withdraw');
  return out;
}

/** Pending, released and source_updated rows of the source room, in the server's order (10 §2). */
export function releaseRows(items: readonly PublicationDto[]): ReleaseRow[] {
  return items
    .filter((p) => p.state === 'pending' || p.state === 'released' || p.state === 'source_updated')
    .map((p) => ({
      id: p.id,
      status: statusOf(p),
      body: p.body,
      audienceRoom: p.audienceRoom.name,
      citedKeys: p.citedDecisionRevisions.map((r) => `${r.key} v${r.revNo}`),
      buttons: buttonsOf(p),
      releaseBody: p.body,
    }));
}

export const emptyLine = (roomName: string): string =>
  `Only ${roomName}'s disclosure owner releases answers`;

const GENERIC = 'That did not go through. Try again.';

/** The truthful line for a failed step; only a 409 whose reason is `source_updated` blames the source. */
export function releaseError(
  verb: ReleaseVerb,
  error: { status?: number; details?: Record<string, unknown> | undefined },
): string {
  if (error.status !== 409) return GENERIC;
  const reason = error.details?.reason;
  if (reason === 'not_pending')
    return 'This answer is already decided. The list is refreshing to show its current state.';
  if (verb === 'release' && reason === 'source_updated')
    return 'Source changed since this answer. Reject it, or ask for a fresh answer.';
  if (verb === 'release' && reason === 'body_mismatch')
    return 'The answer changed. The list is refreshing; read it again before releasing.';
  return GENERIC;
}
