import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** What the fake provider recorded about one request; prompt and completion text are not kept. */
export interface FakeProviderRequest {
  path: string;
  authorized: boolean;
  model: unknown;
  stream: unknown;
  streamOptions: unknown;
  hasTemperature: boolean;
}

export interface FakeProviderOptions {
  /** The key the provider expects as a bearer token. */
  apiKey?: string;
  /** Text of each streamed answer, in order; the last one repeats. */
  answers?: string[];
  /** Answer every request with this HTTP status instead of streaming. */
  failStatus?: number;
  /** Called when a request arrives, before it is answered (tests read the database here). */
  onRequest?: () => void | Promise<void>;
  /** Answer the first requests with these statuses, one each, then answer normally. */
  failStatuses?: number[];
  /** Cut the connection after this many streamed chunks (a failure after streaming began). */
  breakAfterChunks?: number;
  /** Leave out the final usage chunk. */
  omitUsage?: boolean;
  /** Wait this long between streamed chunks. */
  chunkDelayMs?: number;
}

export interface FakeProvider {
  url: string;
  apiKey: string;
  requests: FakeProviderRequest[];
  close(): Promise<void>;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * An OpenAI-compatible chat-completions server with scripted answers and a request log. Streams
 * the answer in word chunks, then a usage chunk, then `[DONE]`.
 */
export async function startFakeProvider(options: FakeProviderOptions = {}): Promise<FakeProvider> {
  const apiKey = options.apiKey ?? 'fake-provider-key';
  const answers = options.answers ?? ['Here is the answer.'];
  const requests: FakeProviderRequest[] = [];
  let turn = 0;
  const failStatuses = [...(options.failStatuses ?? [])];
  const server: Server = createServer((req, res) => {
    void (async () => {
      const body = await readJson(req);
      requests.push({
        path: req.url ?? '',
        authorized: req.headers.authorization === `Bearer ${apiKey}`,
        model: body.model,
        stream: body.stream,
        streamOptions: body.stream_options,
        hasTemperature: 'temperature' in body,
      });
      await options.onRequest?.();
      const scripted = failStatuses.shift();
      if (options.failStatus || scripted) {
        res.writeHead((options.failStatus ?? scripted) as number, {
          'content-type': 'application/json',
        });
        res.end('{"error":"scripted failure"}');
        return;
      }
      const text = answers[Math.min(turn++, answers.length - 1)] ?? '';
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-request-id': `fake-${requests.length}`,
      });
      const chunk = (delta: object, extra: object = {}): string =>
        `data: ${JSON.stringify({ id: 'fake', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: null }], ...extra })}\n\n`;
      let sent = 0;
      for (const word of text.split(/(?<= )/)) {
        res.write(chunk({ content: word }));
        if (options.breakAfterChunks !== undefined && ++sent >= options.breakAfterChunks) {
          // Let the chunk reach the client before the connection is cut.
          await new Promise((r) => setTimeout(r, 100));
          res.destroy();
          return;
        }
        if (options.chunkDelayMs) await new Promise((r) => setTimeout(r, options.chunkDelayMs));
      }
      res.write(
        `data: ${JSON.stringify({ id: 'fake', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`,
      );
      if (!options.omitUsage) {
        res.write(
          `data: ${JSON.stringify({ id: 'fake', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`,
        );
      }
      res.end('data: [DONE]\n\n');
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    apiKey,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
