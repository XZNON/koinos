import { useSession } from '../api/queries.js';
import { demoBadgeVisible } from '../lib/persona.js';

/** Stays for everyone in a demo workspace, so simulated history is always labelled (10 §7). */
export function DemoBadge() {
  const session = useSession();
  if (!session.data || !demoBadgeVisible(session.data)) return null;
  return (
    <span
      data-testid="demo-badge"
      className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900"
    >
      Demo workspace
    </span>
  );
}
