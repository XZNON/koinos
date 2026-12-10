import type { ArtifactRevisionDto } from '@koinos/contracts';
import { staleBadgeLines } from './stale-badge.js';

/** The `Stale` badge with what the draft is based on (10 §4). Nothing renders when it is current. */
export function StaleBadge({ basis }: { basis: ArtifactRevisionDto['staleBasis'] }) {
  const lines = staleBadgeLines(basis);
  if (lines.length === 0) return null;
  return (
    <span data-testid="stale-badge" className="inline-flex flex-col gap-0.5">
      <span className="w-fit rounded bg-amber-100 px-1 text-xs font-medium text-amber-900">
        Stale
      </span>
      {lines.map((l) => (
        <span key={l} className="text-xs text-gray-700">
          {l}
        </span>
      ))}
    </span>
  );
}
