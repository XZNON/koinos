/** A response reduced to what callers use. The body is parsed JSON or undefined; never logged (C-5). */
export interface JiraResponse {
  status: number;
  body: unknown;
  /** From a `Retry-After` header given in seconds, at most 60 s. */
  retryAfterMs?: number;
}

export interface JiraGetOptions {
  token: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Waits for the installation's request budget (bucket.ts). */
  throttle?: () => Promise<void>;
  /** Receives the path template, status and latency, and the action ID when known; nothing else (C-5). */
  log?: (entry: { path: string; status: number | 'error'; ms: number; actionId?: string }) => void;
  actionId?: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RETRY_AFTER_MS = 60_000;

function retryAfter(res: Response): { retryAfterMs: number } | Record<string, never> {
  const seconds = Number(res.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0
    ? { retryAfterMs: Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) }
    : {};
}

async function readBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

function logger(
  opts: JiraGetOptions,
  logPath: string,
  started: number,
): (status: number | 'error') => void {
  return (status) =>
    opts.log?.({
      path: logPath,
      status,
      ms: Date.now() - started,
      ...(opts.actionId ? { actionId: opts.actionId } : {}),
    });
}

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
  await opts.throttle?.();
  const log = logger(opts, logPath, Date.now());
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${opts.token}`, accept: 'application/json' },
      signal,
    });
    const body = await readBody(res);
    log(res.status);
    return { status: res.status, body, ...retryAfter(res) };
  } catch {
    log('error');
    return null;
  }
}

export type JiraPostResult =
  | ({ kind: 'response' } & JiraResponse)
  /** No byte of the request was written: definitely no effect. */
  | { kind: 'not_written' }
  /** The request may have been processed: a timeout, or a reset after connect. */
  | { kind: 'lost'; reason: 'timeout' | 'connection_reset' };

const BEFORE_CONNECT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ERR_INVALID_URL',
]);

/**
 * One POST, never retried (C-2). Tells "no byte written" (DNS or TCP connect failure) from a
 * timeout or reset after the body may have been written: only the first is safe to call
 * `connect_failed`.
 */
export async function jiraPost(
  url: string,
  logPath: string,
  payload: unknown,
  opts: JiraGetOptions,
): Promise<JiraPostResult> {
  await opts.throttle?.();
  const log = logger(opts, logPath, Date.now());
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${opts.token}`,
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });
    const body = await readBody(res);
    log(res.status);
    return { kind: 'response', status: res.status, body, ...retryAfter(res) };
  } catch (err) {
    log('error');
    const code = (err as { cause?: { code?: unknown } }).cause?.code;
    if (typeof code === 'string' && BEFORE_CONNECT.has(code)) return { kind: 'not_written' };
    return { kind: 'lost', reason: timeout.aborted ? 'timeout' : 'connection_reset' };
  }
}
