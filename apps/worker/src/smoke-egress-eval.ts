import { RUN_ENV_KEYS } from './supervisor/env.js';

/** What one outbound `fetch` attempt did: an HTTP status, or an error/timeout. */
export type FetchOutcome = { kind: 'status'; status: number } | { kind: 'error'; reason: string };

/**
 * An outside host must be unreachable: a timeout or a connection error counts as blocked, any HTTP
 * status (even 403 or 5xx) means a packet got through and fails the smoke (INV-27).
 */
export function evaluateBlocked(target: string, outcome: FetchOutcome): string | null {
  return outcome.kind === 'error'
    ? null
    : `${target} answered HTTP ${outcome.status}; the worker must have no egress`;
}

/** The internal web service must answer 200 on its health endpoint. */
export function evaluateReachable(target: string, outcome: FetchOutcome): string | null {
  if (outcome.kind === 'error') return `${target} is unreachable (${outcome.reason})`;
  return outcome.status === 200 ? null : `${target} answered HTTP ${outcome.status}, expected 200`;
}

/** What a slot-uid probe saw when it read another process's environment. */
export interface ProcReadOutcome {
  path: string;
  /** Error code of the read (`EACCES`), or `read` when content came back. */
  result: string;
}

/** `EACCES` passes; readable content or any other error fails (INV-27). */
export function evaluateProcRead(outcome: ProcReadOutcome): string | null {
  if (outcome.result === 'EACCES') return null;
  return outcome.result === 'read'
    ? `${outcome.path} was readable by the run uid`
    : `${outcome.path} gave ${outcome.result}, expected EACCES`;
}

/** The probe's own environment must hold exactly the allowlisted keys (INV-27). */
export function evaluateProbeEnv(keys: readonly string[]): string | null {
  const expected = [...RUN_ENV_KEYS].sort();
  const actual = [...keys].sort();
  return JSON.stringify(expected) === JSON.stringify(actual)
    ? null
    : `run environment keys differ from the allowlist: ${actual.join(',')}`;
}
