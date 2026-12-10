import type { AttemptDto } from '@koinos/contracts';

/** "mm:ss" left on a lease; never negative. */
export function leaseCountdown(leaseExpiresAt: string, now: Date): string {
  const ms = Math.max(0, new Date(leaseExpiresAt).getTime() - now.getTime());
  const total = Math.floor(ms / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/**
 * The one line an external attempt shows in the attempts panel (10 §UI states, "External attempt"):
 * who holds it and for how long, or that it was fenced. Evidence of late results is a separate line.
 * `agent` and `person` are display names resolved by the caller.
 */
export function externalAttemptLabel(
  attempt: Pick<AttemptDto, 'state' | 'outcome' | 'leaseExpiresAt' | 'lateResults'>,
  names: { agent: string; person: string },
  now: Date,
): string {
  if (attempt.state === 'ended') {
    if (attempt.outcome === 'fenced') return 'Lease expired · attempt fenced';
    if (attempt.outcome === 'released') return `Released by ${names.agent} for ${names.person}`;
    return `Ended (${attempt.outcome ?? 'unknown'})`;
  }
  const left = attempt.leaseExpiresAt ? leaseCountdown(attempt.leaseExpiresAt, now) : '00:00';
  return `Claimed by ${names.agent} for ${names.person} · lease ends in ${left}`;
}

/** "Late result from attempt n · evidence only" for each result kept after the fence (INV-18). */
export function lateResultLabel(attemptNo: number): string {
  return `Late result from attempt ${attemptNo} · evidence only`;
}
