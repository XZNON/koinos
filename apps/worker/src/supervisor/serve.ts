import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';

/** A fresh server password per run: only ever held in memory and in the two processes' environment. */
export function randomServerPassword(): string {
  return randomBytes(24).toString('base64url');
}

const LISTENING = /server listening on (http:\/\/127\.0\.0\.1:\d+)/;

/**
 * Reads the base URL that `opencode serve --port 0` prints once it listens. Resolves null when the
 * stream ends first. The stream keeps being drained so the server never blocks on its stdout.
 */
export function readListenUrl(stream: Readable): Promise<string | null> {
  return new Promise((resolve) => {
    let seen = '';
    let found = false;
    stream.on('data', (chunk: Buffer | string) => {
      if (found) return;
      seen = (seen + chunk.toString()).slice(-2_000);
      const match = LISTENING.exec(seen);
      if (match?.[1]) {
        found = true;
        seen = '';
        resolve(match[1]);
      }
    });
    const end = (): void => resolve(null);
    stream.once('end', end);
    stream.once('error', end);
    stream.once('close', end);
  });
}

export interface McpProbe {
  url: string;
  password: string;
  /** The run directory: OpenCode keys its MCP clients by directory. */
  dir: string;
}

/**
 * True once the server reports its `koinos` MCP server as `connected` (08 §3 step 4). A 503
 * `service_starting`, an empty list, `pending` or any error is "not yet".
 */
export async function mcpConnected(probe: McpProbe): Promise<boolean> {
  try {
    const res = await fetch(`${probe.url}/api/mcp?directory=${encodeURIComponent(probe.dir)}`, {
      headers: {
        authorization: `Basic ${Buffer.from(`opencode:${probe.password}`).toString('base64')}`,
      },
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { data?: unknown };
    const entries = Array.isArray(body.data) ? (body.data as unknown[]) : [];
    return entries.some(
      (e) =>
        typeof e === 'object' &&
        e !== null &&
        (e as { name?: unknown }).name === 'koinos' &&
        (e as { status?: { status?: unknown } }).status?.status === 'connected',
    );
  } catch {
    return false;
  }
}
