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
      className="border-b border-amber-300 bg-amber-100 px-4 py-1 text-sm text-amber-900"
    >
      {text}
    </p>
  );
}
