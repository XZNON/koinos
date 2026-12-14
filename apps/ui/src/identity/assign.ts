import type { PrincipalKind } from '@koinos/contracts';

/** Hue angles of `--color-id-1` … `-8` in `styles.css` (a test keeps them in step). */
export const HUES = [50, 122, 160, 200, 240, 278, 318, 352] as const;
export const SLOTS = HUES.length;
/** Agent patterns: stripes, dots, grid, crosshatch (`.id-tex-0` … `-3`). */
export const PATTERNS = 4;

/** `slot` is 0-based (token `--color-id-<slot + 1>`); `pattern` only matters for agents. */
export interface Identity {
  slot: number;
  pattern: number;
}

export interface Who {
  id: string;
  kind: PrincipalKind;
}

const isAgent = (kind: PrincipalKind) => kind === 'agent' || kind === 'external_agent';

/** FNV-1a over the id: stable across sessions and readers. */
function hash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function baseIdentity(id: string, kind: PrincipalKind): Identity {
  const h = hash(id);
  return {
    slot: h % SLOTS,
    pattern: isAgent(kind) ? Math.floor(h / SLOTS) % PATTERNS : 0,
  };
}

function hueGap(a: number, b: number): number {
  const d = Math.abs((HUES[a] ?? 0) - (HUES[b] ?? 0));
  return Math.min(d, 360 - d);
}

/** Of `candidates`, the slot farthest (by hue angle) from every slot in `from`; ties go to the lowest. */
function farthest(candidates: number[], from: number[], base: number): number {
  if (from.length === 0) return candidates.includes(base) ? base : (candidates[0] ?? base);
  let best = candidates[0] ?? base;
  let bestGap = -1;
  for (const c of candidates) {
    const gap = Math.min(...from.map((f) => hueGap(c, f)));
    if (gap > bestGap) {
      best = c;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * Colours for a room's members, people and agents together, in id order (uuid v7: a later id sorts
 * later). A member keeps its base hue when nobody earlier has it, otherwise takes the free hue
 * farthest from those taken. When no hue is free a person reuses a hue no other person has, an
 * agent a hue and pattern pair no other agent has. Agents use all four patterns before one repeats.
 * Adding a member never moves anyone with a smaller id; one with a smaller id than others can.
 */
export function resolveRoom(members: readonly Who[]): Map<string, Identity> {
  const out = new Map<string, Identity>();
  const sorted = [...members].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const all = Array.from({ length: SLOTS }, (_, i) => i);
  const taken: number[] = [];
  const byPeople: number[] = [];
  const byAgents: number[] = [];
  const patternUse = new Array<number>(PATTERNS).fill(0);
  const pairs = new Set<string>();
  for (const m of sorted) {
    if (out.has(m.id)) continue;
    const base = baseIdentity(m.id, m.kind);
    const agent = isAgent(m.kind);
    const free = all.filter((s) => !taken.includes(s));
    let slot: number;
    if (free.length > 0) {
      slot = free.includes(base.slot) ? base.slot : farthest(free, taken, base.slot);
    } else if (agent) {
      // Least used by agents first, so hue and pattern pairs stay unique as long as possible.
      const used = all.map((s) => byAgents.filter((x) => x === s).length);
      const least = Math.min(...used);
      const open = all.filter((s) => used[s] === least);
      slot = open.includes(base.slot) ? base.slot : farthest(open, byAgents, base.slot);
    } else {
      const open = all.filter((s) => !byPeople.includes(s));
      slot =
        open.length === 0
          ? base.slot
          : open.includes(base.slot)
            ? base.slot
            : farthest(open, byPeople, base.slot);
    }
    taken.push(slot);
    if (!agent) {
      byPeople.push(slot);
      out.set(m.id, { slot, pattern: 0 });
      continue;
    }
    byAgents.push(slot);
    const least = Math.min(...patternUse);
    let pattern = base.pattern;
    while (patternUse[pattern] !== least) pattern = (pattern + 1) % PATTERNS;
    for (let n = 0; n < PATTERNS && pairs.has(`${slot}/${pattern}`); n += 1)
      pattern = (pattern + 1) % PATTERNS;
    pairs.add(`${slot}/${pattern}`);
    patternUse[pattern] = (patternUse[pattern] ?? 0) + 1;
    out.set(m.id, { slot, pattern });
  }
  return out;
}

export function lookup(
  map: ReadonlyMap<string, Identity> | undefined,
  id: string,
  kind: PrincipalKind,
): Identity {
  return map?.get(id) ?? baseIdentity(id, kind);
}
