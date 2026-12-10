import { GatewayError } from './errors.js';
import { prepareBody } from './openai-compatible.js';
import type { ResolvedRoute } from './routes.js';

export const CONNECT_TIMEOUT_MS = 5_000;
export const FIRST_BYTE_TIMEOUT_MS = 60_000;

export interface GatewayLogEntry {
  route: string;
  provider: string;
  model: string;
  providerRequestId: string | null;
  status: number;
  ms: number;
  runId?: string;
  /** System One only: the calling workspace, whether the fallback answered, and the question count. */
  workspaceId?: string;
  fallbackUsed?: boolean;
  questions?: number;
  promptTokens?: number;
  completionTokens?: number;
  /** Settled cost in micro-USD (08 §5 step 7). */
  costMicrousd?: number;
}

export interface UpstreamResponse {
  status: number;
  contentType: string;
  /** The provider's byte stream, passed through unbuffered. */
  body: ReadableStream<Uint8Array>;
}

export interface ForwardOptions {
  resolved: ResolvedRoute;
  body: Record<string, unknown>;
  /** Aborts the upstream request when the client goes away. */
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  firstByteTimeoutMs?: number;
  log?: (entry: GatewayLogEntry) => void;
  runId?: string;
}

/**
 * Forwards one chat completion and returns the provider's stream. A provider 429 or 5xx, a
 * connect error or a timeout before the response starts is `provider_unavailable` (503); there is
 * no pause or retry yet (S4). Logs route, provider, model, provider request ID and latency; never
 * a prompt, a completion or a key (V1-53).
 */
export async function forwardChatCompletion(options: ForwardOptions): Promise<UpstreamResponse> {
  const { resolved } = options;
  const doFetch = options.fetchImpl ?? fetch;
  const started = Date.now();
  const timeout = new AbortController();
  const timer = setTimeout(
    () => timeout.abort(),
    options.firstByteTimeoutMs ?? FIRST_BYTE_TIMEOUT_MS,
  );
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout.signal])
    : timeout.signal;
  let response: Response;
  try {
    response = await doFetch(`${resolved.provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${resolved.provider.apiKey}`,
      },
      body: JSON.stringify(prepareBody(resolved.route, options.body)),
      signal,
    });
  } catch {
    clearTimeout(timer);
    options.log?.(entry(options, null, 0, started));
    throw new GatewayError('provider_unavailable', 'The model provider is unavailable');
  }
  clearTimeout(timer);
  options.log?.(entry(options, response.headers.get('x-request-id'), response.status, started));
  if (response.status === 429 || response.status >= 500 || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new GatewayError('provider_unavailable', 'The model provider is unavailable');
  }
  return {
    status: response.status,
    contentType: response.headers.get('content-type') ?? 'application/json',
    body: response.body,
  };
}

function entry(
  options: ForwardOptions,
  providerRequestId: string | null,
  status: number,
  started: number,
): GatewayLogEntry {
  return {
    route: options.resolved.name,
    provider: options.resolved.providerName,
    model: options.resolved.route.model,
    providerRequestId,
    status,
    ms: Date.now() - started,
    ...(options.runId ? { runId: options.runId } : {}),
  };
}
