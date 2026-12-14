import type { PrincipalKind } from '@koinos/contracts';

/** Ten hues (`--color-id-1` … `-10`) and four agent patterns (docs/spec/10 §3). */
export const SLOTS = 10;
export const PATTERNS = 4;
/** A taken slot moves three on (coprime with ten), so colours that clash land far apart in hue. */
const STEP = 3;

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

const baseIndex = (id: string) => hash(id);

export function baseIdentity(id: string, kind: PrincipalKind): Identity {
  const h = baseIndex(id);
  return isAgent(kind)
    ? { slot: h % SLOTS, pattern: Math.floor(h / SLOTS) % PATTERNS }
    : { slot: h % SLOTS, pattern: 0 };
}

/**
 * Colours for a room's members: people and agents are resolved separately, in id order (uuid v7, so
 * a later joiner sorts last and never moves anyone). Taken slots move to the next free one; past
 * the ten hues the base slot is reused (agents then vary the pattern first).
 */
export function resolveRoom(members: readonly Who[]): Map<string, Identity> {
  const out = new Map<string, Identity>();
  const sorted = [...members].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const people = new Set<number>();
  const hues = new Array<number>(SLOTS).fill(0);
  const pairs = new Set<string>();
  for (const m of sorted) {
    if (out.has(m.id)) continue;
    const base = baseIdentity(m.id, m.kind);
    if (!isAgent(m.kind)) {
      let at = base.slot;
      if (people.size < SLOTS) while (people.has(at)) at = (at + STEP) % SLOTS;
      people.add(at);
      out.set(m.id, { slot: at, pattern: 0 });
      continue;
    }
    // The least used hue first (from the base hue on), then the first free pattern on it.
    const least = Math.min(...hues);
    let slot = base.slot;
    while (hues[slot] !== least) slot = (slot + STEP) % SLOTS;
    let pattern = base.pattern;
    if (hues[slot] !== undefined && (hues[slot] as number) < PATTERNS)
      while (pairs.has(`${slot}/${pattern}`)) pattern = (pattern + 1) % PATTERNS;
    pairs.add(`${slot}/${pattern}`);
    hues[slot] = (hues[slot] ?? 0) + 1;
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
