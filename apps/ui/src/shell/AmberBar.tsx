import { TriangleAlert } from 'lucide-react';
import { useSession } from '../api/queries.js';
import { amberBarText } from '../lib/persona.js';

/** Shown on every screen while acting as a persona (10 §7, INV-29); follows the session, not a flag. */
export function AmberBar() {
  const session = useSession();
  const text = session.data ? amberBarText(session.data) : null;
  if (!text) return null;
  return (
    <p
      role="status"
      data-testid="amber-bar"
      className="flex items-center gap-2 border-b border-amber-line bg-amber-soft px-4 py-1.5 text-sm text-amber-ink"
    >
      <TriangleAlert
        aria-hidden
        size={16}
        strokeWidth={1.5}
        absoluteStrokeWidth
        className="shrink-0"
      />
      {text}
    </p>
  );
}
