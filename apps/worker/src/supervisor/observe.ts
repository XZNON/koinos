import type { Readable } from 'node:stream';

export interface Observed {
  bytes: number;
  events: number;
  usage?: { inputTokens: number; outputTokens: number };
  /** The last at most 8 KB of assistant text, held in memory only (ruling 16 on #35). */
  tail: string;
}

export const TAIL_MAX_BYTES = 8 * 1024;

/**
 * Reads OpenCode's JSON event stream for termination and usage only (08 §3 step 5). It never
 * logs message text: byte and event counts and token usage are all that is logged. The last 8 KB of
 * assistant text stays in memory for a stopped or failed run's late result.
 */
export function observe(stream: Readable): Promise<Observed> {
  return new Promise((resolve) => {
    const seen: Observed = { bytes: 0, events: 0, tail: '' };
    let buffer = '';
    const take = (line: string): void => {
      if (!line.trim()) return;
      seen.events++;
      try {
        const event = JSON.parse(line) as {
          type?: unknown;
          part?: { text?: unknown };
          usage?: { input?: unknown; output?: unknown };
        };
        // OpenCode's `{type:'text', part:{text}}` event (shape not pinned by the repo: see the PR).
        if (event.type === 'text' && typeof event.part?.text === 'string') {
          seen.tail = Buffer.from(`${seen.tail}${event.part.text}\n`)
            .subarray(-TAIL_MAX_BYTES)
            .toString();
        }
        const { input, output } = event.usage ?? {};
        if (typeof input === 'number' && typeof output === 'number') {
          seen.usage = { inputTokens: input, outputTokens: output };
        }
      } catch {
        // not JSON: counted, never kept
      }
    };
    stream.on('data', (chunk: Buffer | string) => {
      seen.bytes += Buffer.byteLength(chunk);
      buffer += chunk.toString();
      let i = buffer.indexOf('\n');
      while (i >= 0) {
        take(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
        i = buffer.indexOf('\n');
      }
      if (buffer.length > 1_000_000) buffer = '';
    });
    const done = (): void => {
      take(buffer);
      resolve(seen);
    };
    stream.once('end', done);
    stream.once('error', done);
    stream.once('close', done);
  });
}
