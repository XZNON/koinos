import { SystemOneResponse } from '@koinos/contracts';
import type { SystemOneClient, SystemOneResult } from '@koinos/core';

/** 2 s primary + 5 s fallback + margin (08 §5). */
export const SYSTEMONE_TIMEOUT_MS = 10_000;

export interface SystemOneClientOptions {
  /** `KOINOS_INTERNAL_URL`, e.g. `http://web:3000`. */
  baseUrl: string;
  /** `KOINOS_SERVICE_TOKEN`: sent in a header, never logged. */
  token: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

async function errorCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown } };
    return typeof body.error?.code === 'string' ? body.error.code : null;
  } catch {
    return null;
  }
}

/**
 * The worker's `SystemOneClient` over `POST /gateway/v1/systemone` (08 §5). Maps the 06 envelope
 * codes to the port's failures; a timeout or a network error is `provider_unavailable`; anything
 * unexpected is `other`. It logs nothing and never puts a body in an error.
 */
export function createSystemOneClient(opts: SystemOneClientOptions): SystemOneClient {
  const doFetch = opts.fetch ?? fetch;
  const url = `${opts.baseUrl.replace(/\/+$/, '')}/gateway/v1/systemone`;
  return {
    async ask(request): Promise<SystemOneResult> {
      let res: Response;
      try {
        res = await doFetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.token}` },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(opts.timeoutMs ?? SYSTEMONE_TIMEOUT_MS),
        });
      } catch {
        return { error: 'provider_unavailable' };
      }
      if (res.status === 200) {
        let json: unknown;
        try {
          json = await res.json();
        } catch {
          return { error: 'other' };
        }
        const parsed = SystemOneResponse.safeParse(json);
        return parsed.success ? parsed.data : { error: 'other' };
      }
      const code = await errorCode(res);
      if (code === 'spend_ceiling_reached') return { error: 'spend_ceiling_reached' };
      if (code === 'kill_switch') return { error: 'kill_switch' };
      if (code === 'provider_unavailable' || res.status === 503 || res.status === 504) {
        return { error: 'provider_unavailable' };
      }
      return { error: 'other' };
    },
  };
}
