/**
 * The persona a Forge request acts as (10 §7). Forge has no cookie session to hold it, so the UI
 * keeps it in memory and sends it as `X-Koinos-Act-As`; a reload falls back to the real person.
 */
export interface PersonaStore {
  get(): string | null;
  set(principalId: string | null): void;
  subscribe(listener: () => void): () => void;
}

export function createPersonaStore(): PersonaStore {
  let current: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(principalId) {
      if (principalId === current) return;
      current = principalId;
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
