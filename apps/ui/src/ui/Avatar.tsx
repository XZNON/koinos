import { cx } from './cx.js';
import { identityStyle, useIdentity } from '../identity/context.js';
import { initials } from './initials.js';

export type AvatarKind = 'person' | 'agent' | 'system';

const LOOK: Record<AvatarKind, string> = {
  person: 'rounded-full bg-accent-soft text-accent-ink',
  agent: 'rounded-control bg-agent text-on-agent',
  system: 'rounded-control bg-sunken text-ink-muted',
};
/** With a principal id: people solid in their colour, agents textured in theirs (#119). */
const OWN: Record<AvatarKind, string> = {
  person: 'rounded-full bg-(--id-solid) text-(--id-on)',
  agent: 'rounded-control',
  system: LOOK.system,
};

/**
 * Initials in a tile. Decorative (`aria-hidden`): the author's name and label (`Agent`, `External`,
 * `Simulated`) are text next to it (10 §3). People are round, agents and the system are rounded
 * squares; an agent also carries a sparkle mark. `id` (the principal id) picks the colour from the
 * room's resolved slots; people are solid saturated, agents carry a pattern with the initials on a plate, the system stays grey.
 */
export function Avatar({
  name,
  id,
  kind = 'person',
  size = 28,
  className,
}: {
  name: string;
  id?: string;
  kind?: AvatarKind;
  size?: number;
  className?: string;
}) {
  const identity = useIdentity(
    id,
    kind === 'agent' ? 'agent' : kind === 'person' ? 'user' : 'system',
  );
  const own = id !== undefined && kind !== 'system';
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.4),
        ...(own ? identityStyle(identity) : {}),
      }}
      className={cx(
        'relative inline-flex shrink-0 items-center justify-center font-semibold select-none',
        own ? OWN[kind] : LOOK[kind],
        own && kind === 'agent' && `id-tex id-tex-${identity.pattern}`,
        className,
      )}
    >
      {kind === 'system' ? (
        'K'
      ) : own && kind === 'agent' ? (
        <span className="id-plate text-(--id-deep)">{initials(name)}</span>
      ) : (
        initials(name)
      )}
      {kind === 'agent' && (
        <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full bg-accent text-on-accent ring-2 ring-surface">
          <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <path d="M12 1.5 14.6 9.4 22.5 12 14.6 14.6 12 22.5 9.4 14.6 1.5 12 9.4 9.4Z" />
          </svg>
        </span>
      )}
    </span>
  );
}
