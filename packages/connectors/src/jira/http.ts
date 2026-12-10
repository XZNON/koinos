/** A response reduced to what callers use. The body is parsed JSON or undefined; never logged (C-5). */
export interface JiraResponse {
  status: number;
  body: unknown;
  /** From a `Retry-After` header given in seconds. */
  retryAfterMs?: number;
}

export interface JiraGetOptions {
  token: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Receives the path template, status and latency, nothing else (C-5). */
  log?: (entry: { path: string; status: number | 'error'; ms: number }) => void;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * GET with a timeout. Returns null when the request failed before a response (timeout, connect
 * error); never throws for provider behaviour (C-1). Logs the path template the caller names,
 * status and latency, never the token or the body (C-5).
 */
export async function jiraGet(
  url: string,
  logPath: string,
  opts: JiraGetOptions,
): Promise<JiraResponse | null> {
  const started = Date.now();
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${opts.token}`, accept: 'application/json' },
      signal,
    });
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = undefined;
    }
    opts.log?.({ path: logPath, status: res.status, ms: Date.now() - started });
    const seconds = Number(res.headers.get('retry-after'));
    return {
      status: res.status,
      body,
      ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterMs: seconds * 1000 } : {}),
    };
  } catch {
    opts.log?.({ path: logPath, status: 'error', ms: Date.now() - started });
    return null;
  }
}
