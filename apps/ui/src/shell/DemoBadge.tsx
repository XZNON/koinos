import { useSession } from '../api/queries.js';
import { demoBadgeVisible } from '../lib/persona.js';
import { Badge } from '../ui/index.js';

/** Stays for everyone in a demo workspace, so simulated history is always labelled (10 §7). */
export function DemoBadge() {
  const session = useSession();
  if (!session.data || !demoBadgeVisible(session.data)) return null;
  return (
    <Badge tone="warning" data-testid="demo-badge">
      Demo workspace
    </Badge>
  );
}
