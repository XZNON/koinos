import type { ArtifactRevisionDto } from '@koinos/contracts';
import { Badge } from '../ui/index.js';
import { staleBadgeLines } from './stale-badge.js';

/** The `Stale` badge with what the draft is based on (10 §4). Nothing renders when it is current. */
export function StaleBadge({ basis }: { basis: ArtifactRevisionDto['staleBasis'] }) {
  const lines = staleBadgeLines(basis);
  if (lines.length === 0) return null;
  return (
    <span data-testid="stale-badge" className="inline-flex flex-col gap-0.5">
      <Badge tone="warning" className="w-fit font-semibold">
        Stale
      </Badge>
      {lines.map((l) => (
        <span key={l} className="text-xs text-ink-muted">
          {l}
        </span>
      ))}
    </span>
  );
}
