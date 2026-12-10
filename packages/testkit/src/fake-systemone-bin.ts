/**
 * Standalone fake System One providers for local browser acceptance (e2e/judgments.spec.ts).
 * Starts the primary on PORT (default 4010) and the fallback on PORT+1, with the keys
 * `KOINOS_FAKE_PROVIDER_KEY` and `KOINOS_FAKE_PROVIDER2_KEY`. `GET /fail?status=503` on PORT+2 makes
 * both answer every request with that status; `status=0` turns it off. Answers are scripted by the
 * question text: a subject with "conflicting" conflicts, a message starting "We decided" is a decision.
 * Never used in production.
 */
import { createServer } from 'node:http';
import { startFakeProvider } from './fake-provider.js';

const port = Number(process.env.PORT ?? 4010);
const choose = (prompt: string, options: string[]): string | undefined => {
  if (options.includes('conflicts'))
    return /conflicting/i.test(prompt) ? 'conflicts' : 'consistent';
  if (options.includes('decision')) return /We decided/.test(prompt) ? 'decision' : 'not_decision';
  return undefined;
};
// HOST is set to 0.0.0.0 by the journey overlay: the web container reaches the fallback by name.
const host = process.env.HOST ?? '127.0.0.1';
// The chat_json fallback answers the same scripted choices, at P 0.97 like the primary.
const jsonContent = (body: Record<string, unknown>): string => {
  try {
    const messages = body.messages as { content: string }[];
    const parsed = JSON.parse(messages[messages.length - 1]?.content ?? '') as {
      questions: { id: string; prompt: string; options: string[] }[];
    };
    return JSON.stringify({
      answers: parsed.questions.map((q) => ({
        id: q.id,
        label: choose(q.prompt, q.options) ?? q.options[0],
        p: 0.97,
      })),
    });
  } catch {
    return '{}';
  }
};
const primary = await startFakeProvider({
  host,
  port,
  apiKey: process.env.KOINOS_FAKE_PROVIDER_KEY ?? 'fake-provider-key',
  systemoneChoose: choose,
});
const fallback = await startFakeProvider({
  host,
  port: port + 1,
  apiKey: process.env.KOINOS_FAKE_PROVIDER2_KEY ?? 'fake2-key',
  systemoneChoose: choose,
  jsonContent,
});
createServer((req, res) => {
  const status = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('status') ?? 0);
  primary.setFailStatus(status);
  fallback.setFailStatus(status);
  res.writeHead(204).end();
}).listen(port + 2, '127.0.0.1', () => {
  process.stdout.write(`fake system one on ${port}, ${port + 1}, control ${port + 2}\n`);
});
