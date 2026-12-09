import type { Readability } from './types.js';

/**
 * I-1 (03): a source enters a run's context only if every principal of the output audience may
 * read it, or it is a release record covering the audience. Anything else is excluded.
 */
export function passesI1(audience: readonly string[], source: Partial<Readability>): boolean {
  if (source.releaseCoversAudience) return true;
  const readers = source.readers;
  if (!readers) return false;
  return audience.every((p) => readers.has(p));
}
