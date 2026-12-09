const HOUR_MS = 60 * 60 * 1000;
export const MAX_WRONG_LINK_CODES = 5;

export interface LinkAttemptLimiter {
  /** True when the account has used up its wrong codes for this hour. */
  exceeded(email: string): boolean;
  recordWrong(email: string): void;
}

/**
 * Five wrong link codes per account per hour (06, 09 §2.3; ruling 13). In memory like the other
 * rate limits: one `web` process, and a restart forgets it.
 */
export function createLinkAttemptLimiter(now: () => number = Date.now): LinkAttemptLimiter {
  const wrong = new Map<string, number[]>();
  const recent = (key: string): number[] => {
    const fresh = (wrong.get(key) ?? []).filter((t) => now() - t < HOUR_MS);
    if (fresh.length > 0) wrong.set(key, fresh);
    else wrong.delete(key);
    return fresh;
  };
  return {
    exceeded: (email) => recent(email.trim().toLowerCase()).length >= MAX_WRONG_LINK_CODES,
    recordWrong(email) {
      const key = email.trim().toLowerCase();
      wrong.set(key, [...recent(key), now()]);
    },
  };
}

/** The process-wide limiter used by invitation accept. */
export const linkAttempts: LinkAttemptLimiter = createLinkAttemptLimiter();
