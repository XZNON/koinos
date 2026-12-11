/**
 * Standalone fake provider for compose acceptance (`ops/compose.fake-provider.yaml`). Serves
 * `POST /v1/chat/completions` (streaming) and `GET /probe-log`.
 *
 * Mode `MODE=g7` (default): drives OpenCode through Code Mode (see fake-provider-scripts/g7.ts).
 * Mode `MODE=script`: the attempt script (fake-provider-scripts/attempt.ts), keyed on markers in e2e task text.
 * Mode `MODE=journey`: the journey script (fake-provider-scripts/journey.ts), keyed on markers in e2e text.
 * Mode `MODE=text`: answers every request with one text and no tool call (plain turns, e2e).
 * The probe log holds tool names, the Code Mode tool results (sandbox probe output) and counters,
 * never prompts or completions of users.
 */
import { createServer } from 'node:http';
import { attemptStep } from './fake-provider-scripts/attempt.js';
import { g7Step, type ChatBody } from './fake-provider-scripts/g7.js';
import { journeyStep } from './fake-provider-scripts/journey.js';

const port = Number(process.env.PORT ?? 4010);
const key = process.env.KOINOS_FAKE_PROVIDER_KEY ?? 'fake-provider-key';
const mode = process.env.MODE ?? 'g7';

interface Entry {
  n: number;
  authorized: boolean;
  toolNames: string[];
  step: number;
  startRace: boolean;
  lastToolResult?: string;
  executeSchema?: unknown;
}
const log: Entry[] = [];

const sse = (obj: unknown): string => `data: ${JSON.stringify(obj)}\n\n`;
const chunk = (delta: object, finish: string | null = null): string =>
  sse({
    id: 'fake',
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: finish }],
  });

createServer((req, res) => {
  void (async () => {
    if (req.method === 'GET' && req.url === '/probe-log') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(log));
      return;
    }
    if (req.method === 'DELETE' && req.url === '/probe-log') {
      log.length = 0;
      res.writeHead(204).end();
      return;
    }
    // Journey mode: this chat double does not speak the Decisions-API shape, so it refuses it (a 4xx), and
    // the gateway's one fallback call reaches the fake System One (08 section 5). Streaming a chat answer
    // there would be read as an answer-less 200 and abstain every judgment.
    if (mode === 'journey' && (req.url ?? '').endsWith('/systemone')) {
      for await (const c of req) void c;
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"not a System One provider"}');
      return;
    }
    let raw = '';
    for await (const c of req) raw += String(c);
    let body: ChatBody = {};
    try {
      body = JSON.parse(raw) as ChatBody;
    } catch {
      /* empty */
    }
    const scripted =
      mode === 'script' ? attemptStep(body) : mode === 'journey' ? journeyStep(body) : null;
    const next = mode === 'g7' ? g7Step(body) : null;
    const results = (body.messages ?? []).filter((m) => m.role === 'tool');
    const lastResult = results.at(-1);
    const exec = body.tools?.find((t) => t.function?.name === 'execute');
    log.push({
      n: log.length + 1,
      authorized: req.headers.authorization === `Bearer ${key}`,
      toolNames: (body.tools ?? []).map((t) => t.function?.name ?? '?'),
      step: next?.index ?? 0,
      startRace: next?.startRace ?? false,
      ...(lastResult
        ? {
            lastToolResult: (typeof lastResult.content === 'string'
              ? lastResult.content
              : JSON.stringify(lastResult.content)
            ).slice(0, 600),
          }
        : {}),
      ...(log.length === 0 && exec ? { executeSchema: exec.function?.parameters } : {}),
    });
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'x-request-id': `fake-${log.length}`,
    });
    if (scripted?.kind === 'stall') {
      // Hold the stream open (a hanging model) until the process is stopped.
      res.write(chunk({ content: 'Working on it. ' }));
      return;
    }
    const delayMs = scripted && 'delayMs' in scripted ? Number(scripted.delayMs) : 0;
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const step = scripted ?? next?.step ?? { kind: 'text' as const, text: 'Here is the answer.' };
    if (step.kind === 'tool') {
      if ('say' in step && step.say) res.write(chunk({ content: step.say }));
      res.write(
        chunk({
          tool_calls: [
            {
              index: 0,
              id: `call_${log.length}`,
              type: 'function',
              function: { name: step.name, arguments: JSON.stringify(step.args) },
            },
          ],
        }),
      );
      res.write(chunk({}, 'tool_calls'));
    } else {
      for (const word of step.text.split(/(?<= )/)) res.write(chunk({ content: word }));
      res.write(chunk({}, 'stop'));
    }
    res.write(
      sse({
        id: 'fake',
        object: 'chat.completion.chunk',
        choices: [],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    );
    res.end('data: [DONE]\n\n');
  })();
}).listen(port, '0.0.0.0', () => {
  process.stdout.write(`fake provider on ${port} (${mode})\n`);
});
