import type { SystemOneAnswer, SystemOneQuestion } from '@koinos/contracts';
import type { ResolvedRoute } from '../../routes.js';
import type { Usage } from '../../usage.js';

/**
 * `unavailable`: connect error, timeout, 429 or 5xx; counts toward the breaker.
 * `rejected`: another 4xx; the provider refused this request, so it does not count (ruling 5 on #23).
 */
export class ProviderFailure extends Error {
  constructor(
    readonly kind: 'unavailable' | 'rejected',
    readonly status: number,
  ) {
    super(`provider ${kind}`);
    this.name = 'ProviderFailure';
  }
}

export interface AdapterInput {
  resolved: ResolvedRoute;
  questions: SystemOneQuestion[];
  /** Covers the whole non-streaming call, the route's `timeout_ms` included. */
  signal: AbortSignal;
  fetchImpl: typeof fetch;
}

export interface AdapterOutput {
  /** One entry per question, same order. */
  answers: SystemOneAnswer[];
  usage: Usage | null;
  status: number;
  requestId: string | null;
}

export type SystemOneAdapter = (input: AdapterInput) => Promise<AdapterOutput>;

export const noAnswers = (questions: SystemOneQuestion[]): SystemOneAnswer[] =>
  questions.map((q) => ({ id: q.id, label: null, p: null }));

export const isProbability = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
