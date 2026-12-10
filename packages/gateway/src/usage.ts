export interface Usage {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
}

function readUsage(value: unknown): Usage | null {
  if (typeof value !== 'object' || value === null) return null;
  const u = (value as { usage?: unknown }).usage;
  if (typeof u !== 'object' || u === null) return null;
  const x = u as Record<string, unknown>;
  const prompt = x.prompt_tokens;
  const completion = x.completion_tokens;
  if (typeof prompt !== 'number' || typeof completion !== 'number') return null;
  const details = x.prompt_tokens_details as { cached_tokens?: unknown } | null | undefined;
  const cached = details?.cached_tokens;
  return {
    promptTokens: prompt,
    completionTokens: completion,
    cachedTokens: typeof cached === 'number' ? cached : 0,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Passes the provider's bytes through unchanged while reading the final `usage` (08 §5 step 7).
 * `onEnd` is awaited before the stream closes, so a client that sees the end can rely on the
 * settlement having run; `completed` is false when the client cancelled or the provider broke.
 * Only the usage numbers are kept, except a non-stream JSON body, buffered to read its `usage`.
 */
export function tapUsage(
  source: ReadableStream<Uint8Array>,
  contentType: string,
  onEnd: (usage: Usage | null, completed: boolean) => Promise<void> | void,
  /** Called after `onEnd` when reading the provider's stream failed (not on a client cancel). */
  onStreamError?: () => Promise<void> | void,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  const sse = contentType.includes('text/event-stream');
  let pending = '';
  let usage: Usage | null = null;
  let ended = false;
  const finish = async (completed: boolean): Promise<void> => {
    if (ended) return;
    ended = true;
    if (!sse) usage = readUsage(parseJson(pending));
    else if (pending.startsWith('data:')) usage = readUsage(parseJson(pending.slice(5))) ?? usage;
    await onEnd(usage, completed);
  };
  const scan = (text: string): void => {
    pending += text;
    if (!sse) return;
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:') || !line.includes('"usage"')) continue;
      usage = readUsage(parseJson(line.slice(5))) ?? usage;
    }
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          scan(decoder.decode());
          await finish(true);
          controller.close();
          return;
        }
        scan(decoder.decode(value, { stream: true }));
        controller.enqueue(value);
      } catch (err) {
        await finish(false);
        await onStreamError?.();
        controller.error(err);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
      await finish(false);
    },
  });
}
