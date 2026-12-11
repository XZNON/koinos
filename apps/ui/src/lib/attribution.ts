import type { PrincipalRef } from '@koinos/contracts';

export interface Attribution {
  name: string;
  /** `Agent`, `External` or `Simulated`; empty for a plain person. */
  labels: string[];
}

/** How an author is named everywhere (10 §3, DN-5). */
export function attribute(p: PrincipalRef): Attribution {
  const labels: string[] = [];
  if (p.simulated) labels.push('Simulated');
  switch (p.kind) {
    case 'system':
      return { name: 'Koinos', labels };
    case 'external_agent':
      labels.unshift('External');
      return {
        name: p.actsFor ? `${p.displayName} for ${p.actsFor.displayName}` : p.displayName,
        labels,
      };
    case 'agent':
      labels.unshift('Agent');
      if (p.helper) {
        // 10 section 4.7 (S16): "<name> · helper by <creator>", and "· retired" once its task ended.
        const by = p.helper.by ? ` · helper by ${p.helper.by.displayName}` : ' · helper';
        return { name: `${p.displayName}${by}${p.helper.retired ? ' · retired' : ''}`, labels };
      }
      return {
        name: p.actsFor ? `${p.actsFor.displayName}'s agent` : p.displayName,
        labels,
      };
    default:
      return { name: p.displayName, labels };
  }
}

/** Audit rows add "· by <real person>" when the real principal is not the actor (10 §3). */
export function byClause(
  actorId: string,
  realPrincipalId: string,
  knownPeople: ReadonlyMap<string, string>,
): string {
  if (actorId === realPrincipalId) return '';
  return ` · by ${knownPeople.get(realPrincipalId) ?? 'another person'}`;
}
