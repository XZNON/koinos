// Pure rules for the effective sources of a draft revision (07 `save_draft`).

export interface DecisionRevisionRef {
  id: string;
  decisionId: string;
  revNo: number;
}

const unique = (ids: readonly string[]): string[] => [...new Set(ids)];

/**
 * based_on = declared ∪ manifest ∪ carried from the previous head, minus a carried revision whose
 * decision has a newer revision in the set. `refs` describes every ID that can be compared; an ID
 * without a ref is kept. HTTP and PAT saves pass an empty manifest.
 */
export function effectiveDecisionRevisionIds(input: {
  declared: readonly string[];
  manifest: readonly string[];
  carried: readonly string[];
  refs: ReadonlyMap<string, DecisionRevisionRef>;
}): string[] {
  const fresh = unique([...input.declared, ...input.manifest]);
  const newest = new Map<string, number>();
  for (const id of fresh) {
    const ref = input.refs.get(id);
    if (ref) newest.set(ref.decisionId, Math.max(newest.get(ref.decisionId) ?? 0, ref.revNo));
  }
  const kept = input.carried.filter((id) => {
    const ref = input.refs.get(id);
    return !ref || (newest.get(ref.decisionId) ?? 0) <= ref.revNo;
  });
  return unique([...fresh, ...kept]);
}

/**
 * cites = declared ∪ manifest ∪ carried, minus a publication superseded by another publication in
 * the set. `supersededBy` maps a publication ID to the publication that superseded it.
 */
export function effectiveCitedPublicationIds(input: {
  declared: readonly string[];
  manifest: readonly string[];
  carried: readonly string[];
  supersededBy: ReadonlyMap<string, string | null>;
}): string[] {
  const all = unique([...input.declared, ...input.manifest, ...input.carried]);
  const inSet = new Set(all);
  return all.filter((id) => {
    const by = input.supersededBy.get(id);
    return !by || !inSet.has(by);
  });
}
