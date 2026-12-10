import type { MessageDto } from '@koinos/contracts';
import { attribute } from '../lib/attribution.js';

/**
 * The label on a message that carries a released answer (10 §3). A `source_updated` answer says
 * only that the source updated, never what changed (Q-02). Other states show no label.
 */
export function releaseLabel(release: MessageDto['release']): string | null {
  if (!release) return null;
  if (release.state === 'source_updated') return 'Source updated · re-release pending';
  if (release.state !== 'released') return null;
  const by = release.releasedBy ? ` by ${attribute(release.releasedBy).name}` : '';
  return `Released from ${release.sourceRoomName}${by}`;
}
