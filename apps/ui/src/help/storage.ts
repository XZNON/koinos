/** The part of `Storage` this app uses. */
export type KeyValueStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type SafeStorage = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
};

/**
 * A key-value wrapper over `localStorage`. Any throw (blocked storage, the Forge iframe, quota)
 * moves that call, and every later one, to an in-memory map: the value then lasts for the page.
 */
export function createSafeStorage(open: () => KeyValueStore | undefined): SafeStorage {
  const memory = new Map<string, string>();
  let store: KeyValueStore | undefined;
  let usable = true;
  try {
    store = open();
  } catch {
    usable = false;
  }
  if (!store) usable = false;

  const guarded = <T>(use: (s: KeyValueStore) => T, fallback: () => T): T => {
    if (!usable || !store) return fallback();
    try {
      return use(store);
    } catch {
      usable = false;
      return fallback();
    }
  };

  return {
    get: (key) =>
      guarded(
        (s) => s.getItem(key),
        () => memory.get(key) ?? null,
      ),
    set: (key, value) => {
      memory.set(key, value);
      guarded(
        (s) => s.setItem(key, value),
        () => undefined,
      );
    },
    remove: (key) => {
      memory.delete(key);
      guarded(
        (s) => s.removeItem(key),
        () => undefined,
      );
    },
  };
}

export const helpStorage: SafeStorage = createSafeStorage(() =>
  typeof localStorage === 'undefined' ? undefined : localStorage,
);

export const WELCOME_KEY = 'koinos.welcome.v1';
