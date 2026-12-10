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
  /** Top-level keys of the JSON body (System One tests check what reached the provider). */
  bodyKeys: string[];
  /** `max_tokens` of the body, when sent. */
  maxTokens: unknown;
  /** The `provider` routing object of the body, when sent. */
  providerField: unknown;
}

export interface FakeProviderOptions {
  /** Listen on this port instead of a free one (standalone use). */
  port?: number;
  /** Listen address; loopback unless a container must be reached by name. */
  host?: string;
  /** Picks the option each System One question is answered with from its prompt; default the first option. */
  systemoneChoose?: (prompt: string, options: string[]) => string | undefined;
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
  /** Wait this long before answering any request (a slow provider). */
  delayMs?: number;
  /** Answers each `POST /systemone` question with its first option at this probability (default 0.97). */
  systemoneP?: number;
  /** Body of a non-streaming chat completion (System One chat_json adapter); default answers the first option. */
  jsonContent?: (body: Record<string, unknown>) => string;
}

export interface FakeProvider {
  url: string;
  apiKey: string;
  requests: FakeProviderRequest[];
  /** Answers every request with this status from now on; 0 turns it off. */
  setFailStatus(status: number): void;
  close(): Promise<void>;
}

/** The chat_json adapter sends the questions as JSON in the last message; answer each with its first option. */
function firstOptionAnswers(body: Record<string, unknown>): string {
  try {
    const messages = body.messages as { content: string }[];
    const last = messages[messages.length - 1];
    const parsed = JSON.parse(last?.content ?? '') as {
      questions: { id: string; options: string[] }[];
    };
    return JSON.stringify({
      answers: parsed.questions.map((q) => ({ id: q.id, label: q.options[0], p: 0.9 })),
    });
  } catch {
    return '{}';
  }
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
  let failNow = 0;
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
        bodyKeys: Object.keys(body),
        maxTokens: body.max_tokens,
        providerField: body.provider,
      });
      await options.onRequest?.();
      if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
      const scripted = failStatuses.shift();
      if (failNow || options.failStatus || scripted) {
        res.writeHead((failNow || options.failStatus || scripted) as number, {
          'content-type': 'application/json',
        });
        res.end('{"error":"scripted failure"}');
        return;
      }
      if ((req.url ?? '').endsWith('/systemone')) {
        // The Decisions-API shape: a choice question answers `choice`, `probabilities`, `confidence`.
        const questions = (body.questions ?? {}) as Record<string, { criteria?: object }>;
        const p = options.systemoneP ?? 0.97;
        const state = (body.state ?? []) as { id: string; prompt: string }[];
        const answers = Object.fromEntries(
          Object.entries(questions).map(([id, q]) => {
            const opts = Object.keys(q.criteria ?? {});
            const prompt = state.find((s) => s.id === id)?.prompt ?? '';
            const pick = options.systemoneChoose?.(prompt, opts) ?? opts[0];
            const probabilities = Object.fromEntries(
              opts.map((o) => [o, o === pick ? p : (1 - p) / Math.max(opts.length - 1, 1)]),
            );
            return [id, { type: 'choice', choice: pick, probabilities, confidence: p }];
          }),
        );
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            model: body.model,
            answers,
            usage: options.omitUsage ? undefined : { input_tokens: 100, output_tokens: 0 },
          }),
        );
        return;
      }
      if (body.stream !== true) {
        const content = options.jsonContent?.(body) ?? firstOptionAnswers(body);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'fake',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: options.omitUsage
              ? undefined
              : { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
          }),
        );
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
  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', resolve),
  );
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    apiKey,
    requests,
    setFailStatus: (status) => {
      failNow = status;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
