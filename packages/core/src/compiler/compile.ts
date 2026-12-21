import { estimateTokens } from './budget.js';
import { passesI1 } from './i1.js';
import { renderSection, sha256 } from './render.js';
import { SECTIONS } from './sections/index.js';
import type { CompileResult, CompileSnapshot, Item, ManifestSource, Section } from './types.js';

/**
 * Context compilation (08 §2): a pure function of a snapshot. Sources the whole audience may not read
 * are dropped (I-1) before anything is rendered or listed in the manifest. Pinned sections are never
 * truncated: if they exceed the budget the result is `context_overflow`. Unpinned sections drop their
 * oldest items first.
 */
function compileOnce(
  snapshot: CompileSnapshot,
  sections: readonly Section[] = SECTIONS,
): CompileResult {
  const parts: { section: Section; items: Item[] }[] = [];
  let used = 0;
  // Pinned sections first for the budget, then the rest in order.
  const built = sections.map((section) => ({
    section,
    items: section
      .build(snapshot)
      .filter((i) => !i.src || passesI1(snapshot.audiencePrincipalIds, i)),
  }));
  for (const b of built) {
    if (b.section.pinned) used += estimateTokens(renderSection(b.section.title, b.items));
  }
  if (used > snapshot.tokenBudget) return { ok: false, error: 'context_overflow' };
  // Unpinned sections claim budget by rank (default: position); the output keeps section order.
  const rankOf = (b: (typeof built)[number]): number => b.section.budgetRank ?? built.indexOf(b);
  const claimOrder = [...built].sort((a, b) => rankOf(a) - rankOf(b));
  for (const b of claimOrder) {
    if (b.section.pinned) {
      parts.push(b);
      continue;
    }
    // Keep the newest items that fit; the rest of the budget is shared in section order.
    // Items are oldest first (newest last) unless the section lists newest first.
    const kept: Item[] = [];
    const newestFirst = b.section.newestFirst === true;
    for (const item of newestFirst ? b.items : [...b.items].reverse()) {
      const cost = estimateTokens(renderSection(b.section.title, [item]));
      if (used + cost > snapshot.tokenBudget) break;
      used += cost;
      if (newestFirst) kept.push(item);
      else kept.unshift(item);
    }
    parts.push({ section: b.section, items: kept });
  }
  parts.sort(
    (a, b) =>
      built.findIndex((x) => x.section === a.section) -
      built.findIndex((x) => x.section === b.section),
  );
  const context = parts
    .filter((p) => p.items.length > 0)
    .map((p) => renderSection(p.section.title, p.items))
    .join('\n');
  const sources: ManifestSource[] = parts.flatMap((p) =>
    p.items.flatMap((i) => (i.src ? [{ ...i.src, reason: p.section.name }] : [])),
  );
  return {
    ok: true,
    context,
    digest: sha256(context),
    sources,
    decisionRevisionIds: sources.filter((s) => s.kind === 'decision_revision').map((s) => s.id),
    // A kept draft's cited publications are effective cites whatever their state (INV-14), so a
    // save by this run carries them; sources and `get publication:` still list released ones only.
    publicationIds: [
      ...new Set([
        ...sources.filter((s) => s.kind === 'publication').map((s) => s.id),
        ...parts.flatMap((p) => p.items.flatMap((i) => i.cites ?? [])),
      ]),
    ],
    tokenBudget: snapshot.tokenBudget,
  };
}

/**
 * Pinned additions must never fail a run that would compile without them. When the pinned sections
 * overflow, the parent moves to the droppable thread list, and then the related tasks of section 4
 * are left out; the budget decides what remains.
 */
export function compile(
  snapshot: CompileSnapshot,
  sections: readonly Section[] = SECTIONS,
): CompileResult {
  let result = compileOnce(snapshot, sections);
  if (result.ok) return result;
  let next = snapshot;
  if (next.triggerParent) {
    next = {
      ...next,
      triggerParent: null,
      thread: [...(next.thread ?? []), next.triggerParent],
    };
    result = compileOnce(next, sections);
    if (result.ok) return result;
  }
  if (next.related) {
    const rest = { ...next };
    delete rest.related;
    result = compileOnce(rest, sections);
  }
  return result;
}
