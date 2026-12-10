import type { ArtifactRevisionDto } from '@koinos/contracts';

/** "Based on <key> vN · current vM" for each cited revision that is no longer the head (10 §4). */
export function staleBadgeLines(basis: ArtifactRevisionDto['staleBasis']): string[] {
  return basis.map((b) => `Based on ${b.key} v${b.revNo} · current v${b.headRevNo}`);
}
