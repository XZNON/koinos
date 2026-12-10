import type { Readable } from 'node:stream';

export interface Observed {
  bytes: number;
  events: number;
  usage?: { inputTokens: number; outputTokens: number };
}

/**
 * Reads OpenCode's JSON event stream for termination and usage only (08 §3 step 5). It never
 * keeps or logs message text: only byte and event counts and token usage survive.
 */
export function observe(stream: Readable): Promise<Observed> {
  return new Promise((resolve) => {
    const seen: Observed = { bytes: 0, events: 0 };
    let buffer = '';
    const take = (line: string): void => {
      if (!line.trim()) return;
      seen.events++;
      try {
        const event = JSON.parse(line) as { usage?: { input?: unknown; output?: unknown } };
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
