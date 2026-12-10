/** In-memory Forge token cache (09 §2.4, DN-11). Never persisted; a restart empties it. */
export const USER_TOKEN_TTL_MS = 60 * 60 * 1000;
export const SYSTEM_TOKEN_TTL_MS = 90 * 60 * 1000;

interface Entry {
  token: string;
  seenAt: number;
}

export interface TokenCache {
  putUser(installationId: string, accountId: string, token: string): void;
  putSystem(installationId: string, token: string): void;
  getUser(installationId: string, accountId: string): string | undefined;
  getSystem(installationId: string): string | undefined;
  /** The installation's Jira API base, kept so background reconcile can call Jira (not a secret). */
  putApiBaseUrl(installationId: string, apiBaseUrl: string): void;
  getApiBaseUrl(installationId: string): string | undefined;
  /** Called on a Jira 401. */
  evictUser(installationId: string, accountId: string): void;
  evictSystem(installationId: string): void;
  /** Drops everything of an installation (uninstall). */
  evictInstallation(installationId: string): void;
}

export function createTokenCache(now: () => number = Date.now): TokenCache {
  const users = new Map<string, Entry>();
  const systems = new Map<string, Entry>();
  // JSON arrays cannot collide the way a delimiter-joined key could.
  const userKey = (i: string, a: string): string => JSON.stringify([i, a]);
  const fresh = (e: Entry | undefined, ttl: number): string | undefined =>
    e && now() - e.seenAt <= ttl ? e.token : undefined;

  const bases = new Map<string, string>();
  return {
    putApiBaseUrl: (i, url) => void bases.set(i, url),
    getApiBaseUrl: (i) => bases.get(i),
    putUser: (i, a, token) => void users.set(userKey(i, a), { token, seenAt: now() }),
    putSystem: (i, token) => void systems.set(i, { token, seenAt: now() }),
    getUser: (i, a) => fresh(users.get(userKey(i, a)), USER_TOKEN_TTL_MS),
    getSystem: (i) => fresh(systems.get(i), SYSTEM_TOKEN_TTL_MS),
    evictUser: (i, a) => void users.delete(userKey(i, a)),
    evictSystem: (i) => void systems.delete(i),
    evictInstallation(i) {
      systems.delete(i);
      for (const k of users.keys()) {
        if ((JSON.parse(k) as string[])[0] === i) users.delete(k);
      }
    },
  };
}
