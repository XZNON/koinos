import type { AdapterInput } from './types.js';
import { ProviderFailure } from './types.js';

/**
 * One non-streaming JSON POST to the provider. The signal covers connecting, the response and the
 * body. A connect error, a timeout, 429 or 5xx is `unavailable`; any other non-2xx is `rejected`.
 * A 2xx body that is not JSON yields `json: null`. Never logs a body or a key.
 */
export async function postJson(
  input: AdapterInput,
  path: string,
  body: unknown,
): Promise<{ json: unknown; status: number; requestId: string | null }> {
  const { resolved, signal } = input;
  let response: Response;
  try {
    response = await input.fetchImpl(`${resolved.provider.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${resolved.provider.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw new ProviderFailure('unavailable', 0);
  }
  const status = response.status;
  const requestId = response.headers.get('x-request-id');
  if (status === 429 || status >= 500) {
    await response.body?.cancel().catch(() => {});
    throw new ProviderFailure('unavailable', status);
  }
  if (status < 200 || status >= 300) {
    await response.body?.cancel().catch(() => {});
    throw new ProviderFailure('rejected', status);
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new ProviderFailure('unavailable', status);
  }
  try {
    return { json: JSON.parse(text) as unknown, status, requestId };
  } catch {
    return { json: null, status, requestId };
  }
}
