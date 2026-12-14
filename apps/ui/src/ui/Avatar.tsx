import { Sparkles } from 'lucide-react';
import { cx } from './cx.js';
import { initials } from './initials.js';

export type AvatarKind = 'person' | 'agent' | 'system';

const LOOK: Record<AvatarKind, string> = {
  person: 'rounded-full bg-accent-soft text-accent-ink',
  agent: 'rounded-control bg-agent text-on-agent',
  system: 'rounded-control bg-sunken text-ink-muted',
};

/**
 * Initials in a tile. Decorative (`aria-hidden`): the author's name and label (`Agent`, `External`,
 * `Simulated`) are text next to it (10 §3). People are round, agents and the system are rounded
 * squares; an agent also carries a sparkle mark.
 */
export function Avatar({
  name,
  kind = 'person',
  size = 28,
  className,
}: {
  name: string;
  kind?: AvatarKind;
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
      className={cx(
        'relative inline-flex shrink-0 items-center justify-center font-semibold select-none',
        LOOK[kind],
        className,
      )}
    >
      {kind === 'system' ? 'K' : initials(name)}
      {kind === 'agent' && (
        <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full bg-accent text-on-accent ring-2 ring-surface">
          <Sparkles size={8} strokeWidth={2} absoluteStrokeWidth />
        </span>
      )}
    </span>
  );
}
