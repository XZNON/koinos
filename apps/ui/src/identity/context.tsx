import type { PrincipalKind } from '@koinos/contracts';
import { createContext, useContext, type CSSProperties } from 'react';
import { cx } from '../ui/cx.js';
import { lookup, type Identity } from './assign.js';

export const Slots = createContext<ReadonlyMap<string, Identity> | undefined>(undefined);

export function useIdentity(id: string | undefined, kind: PrincipalKind): Identity {
  return lookup(useContext(Slots), id ?? '', kind);
}

/** Inline custom properties read by `.id-tex` and the colour classes (tokens only). */
export function identityStyle(identity: Identity, strong = false): CSSProperties {
  const n = identity.slot + 1;
  // The strip beside agent text swaps fill and line so the pattern shows at 4 px.
  if (strong) {
    return {
      '--id-ink': `var(--color-id-${n})`,
      '--id-soft': `var(--color-id-${n})`,
      '--id-line': `var(--color-id-${n}-soft)`,
    } as CSSProperties;
  }
  return {
    '--id-ink': `var(--color-id-${n})`,
    '--id-soft': `var(--color-id-${n}-soft)`,
    '--id-line': `var(--color-id-${n}-pattern)`,
  } as CSSProperties;
}

export const isAgentKind = (kind: PrincipalKind) => kind === 'agent' || kind === 'external_agent';

/**
 * A principal's name in their colour. One plain text node. Agents with `tag` sit on a small label
 * with their pattern; the system stays neutral.
 */
export function IdName({
  id,
  kind,
  tag = false,
  className,
  children,
}: {
  id: string;
  kind: PrincipalKind;
  tag?: boolean;
  className?: string;
  children: string;
}) {
  const identity = useIdentity(id, kind);
  if (kind === 'system') return <span className={className}>{children}</span>;
  const textured = tag && isAgentKind(kind);
  return (
    <span
      style={identityStyle(identity)}
      className={cx(
        'text-(--id-ink)',
        textured && `id-tex id-tex-${identity.pattern} rounded-control px-1.5`,
        className,
      )}
    >
      {children}
    </span>
  );
}
