import type { PrincipalKind } from '@koinos/contracts';
import { createContext, useContext, type CSSProperties } from 'react';
import { cx } from '../ui/cx.js';
import { lookup, type Identity } from './assign.js';

export const Slots = createContext<ReadonlyMap<string, Identity> | undefined>(undefined);

export function useIdentity(id: string | undefined, kind: PrincipalKind): Identity {
  return lookup(useContext(Slots), id ?? '', kind);
}

/** Inline custom properties read by `.id-tex` and the colour classes (tokens only). */
export function identityStyle(identity: Identity, strip = false): CSSProperties {
  const n = `--color-id-${identity.slot + 1}`;
  return {
    '--id-ink': `var(${n})`,
    '--id-deep': `var(${n}-deep)`,
    '--id-solid': `var(${n}-solid)`,
    '--id-on': `var(${n}-on)`,
    // The strip beside agent text swaps fill and line so the pattern shows at 6 px.
    '--id-soft': strip ? `var(${n}-solid)` : `var(${n}-soft)`,
    '--id-line': strip ? `var(${n}-soft)` : `var(${n}-pattern)`,
    ...(strip ? { '--id-p': '6px' } : {}),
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
        textured
          ? `id-tex id-tex-${identity.pattern} rounded-control -my-0.5 px-1.5 py-0.5`
          : 'text-(--id-ink)',
        className,
      )}
    >
      {textured ? <span className="id-plate px-0.5">{children}</span> : children}
    </span>
  );
}
