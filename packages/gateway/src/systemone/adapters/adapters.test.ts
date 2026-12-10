import { describe, expect, it } from 'vitest';
import type { ResolvedRoute } from '../../routes.js';
import { chatJsonAdapter } from './chat-json.js';
import { subqAdapter } from './subq.js';
import { ProviderFailure, type AdapterInput } from './types.js';

const questions = [
  { id: 'a', prompt: 'P1', options: ['yes', 'no'] },
  { id: 'b', prompt: 'P2', options: ['x', 'y', 'z'] },
];
const resolved = {
  name: 'judgments.default',
  providerName: 'p',
  provider: { baseUrl: 'https://p.test/v1', apiKey: 'k' },
  route: {
    kind: 'systemone',
    provider: 'p',
    model: 'route-model',
    drop_params: [],
    max_output_tokens: 512,
    request_extra: { provider: { order: ['Pin'] } },
    price_usd_per_mtok: { input: 1, output: 1 },
  },
} as unknown as ResolvedRoute;

interface Seen {
  url: string;
  body: Record<string, unknown>;
}
function run(
  adapter: typeof chatJsonAdapter,
  reply: { status?: number; json?: unknown; text?: string },
) {
  const seen: Seen[] = [];
  const fetchImpl = ((url: string, init: { body: string }) => {
    seen.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
    return Promise.resolve(
      new Response(reply.text ?? JSON.stringify(reply.json ?? {}), {
        status: reply.status ?? 200,
      }),
    );
  }) as unknown as typeof fetch;
  const input: AdapterInput = { resolved, questions, signal: AbortSignal.timeout(2000), fetchImpl };
  return { seen, result: adapter(input) };
}
const chat = (content: unknown, usage: unknown = { prompt_tokens: 7, completion_tokens: 3 }) => ({
  json: {
    choices: [
      { message: { content: typeof content === 'string' ? content : JSON.stringify(content) } },
    ],
    usage,
  },
});

describe('chat_json adapter', () => {
  it('sends the route model, pin and max_tokens, no stream, no caller routing fields', async () => {
    const { seen, result } = run(chatJsonAdapter, chat({ answers: [] }));
    await result;
    expect(seen[0]?.url).toBe('https://p.test/v1/chat/completions');
    expect(seen[0]?.body).toMatchObject({
      model: 'route-model',
      max_tokens: 512,
      provider: { order: ['Pin'] },
    });
    expect(seen[0]?.body.stream).toBeUndefined();
    expect(seen[0]?.body.models).toBeUndefined();
  });
  it('parses valid answers, ignores extra ids and reads usage', async () => {
    const { result } = run(
      chatJsonAdapter,
      chat({
        answers: [
          { id: 'a', label: 'no', p: 0.8 },
          { id: 'b', label: 'z', p: 1 },
          { id: 'extra', label: 'q', p: 1 },
        ],
      }),
    );
    const out = await result;
    expect(out.answers).toEqual([
      { id: 'a', label: 'no', p: 0.8 },
      { id: 'b', label: 'z', p: 1 },
    ]);
    expect(out.usage).toEqual({ promptTokens: 7, completionTokens: 3, cachedTokens: 0 });
  });
  it('malformed JSON, a label outside the options, p outside 0..1 and a missing id give null', async () => {
    expect((await run(chatJsonAdapter, chat('not json')).result).answers).toEqual([
      { id: 'a', label: null, p: null },
      { id: 'b', label: null, p: null },
    ]);
    const out = await run(chatJsonAdapter, chat({ answers: [{ id: 'a', label: 'maybe', p: 0.9 }] }))
      .result;
    expect(out.answers.map((a) => a.label)).toEqual([null, null]);
    const high = await run(chatJsonAdapter, chat({ answers: [{ id: 'a', label: 'yes', p: 1.2 }] }))
      .result;
    expect(high.answers[0]).toEqual({ id: 'a', label: null, p: null });
  });
  it('a fenced JSON answer is accepted; missing usage is null', async () => {
    const { result } = run(
      chatJsonAdapter,
      chat('```json\n{"answers":[{"id":"a","label":"yes","p":0.5}]}\n```', null),
    );
    const out = await result;
    expect(out.answers[0]).toEqual({ id: 'a', label: 'yes', p: 0.5 });
    expect(out.usage).toBeNull();
  });
  it('429 and 5xx are unavailable; other 4xx are rejected', async () => {
    for (const [status, kind] of [
      [429, 'unavailable'],
      [503, 'unavailable'],
      [400, 'rejected'],
      [401, 'rejected'],
      [422, 'rejected'],
    ] as const) {
      const err = await run(chatJsonAdapter, { status }).result.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderFailure);
      expect((err as ProviderFailure).kind).toBe(kind);
    }
  });
});

describe('subq adapter (Decisions API shape)', () => {
  it('maps questions to choice questions and answers to label and the probability of the choice', async () => {
    const { seen, result } = run(subqAdapter, {
      json: {
        answers: {
          a: {
            type: 'choice',
            choice: 'no',
            probabilities: { yes: 0.1, no: 0.9 },
            confidence: 0.9,
          },
          b: { type: 'choice', choice: 'y', probabilities: {}, confidence: 1 },
        },
        usage: { input_tokens: 40, output_tokens: 0 },
      },
    });
    const out = await result;
    expect(seen[0]?.url).toBe('https://p.test/v1/systemone');
    expect(Object.keys(seen[0]?.body ?? {}).sort()).toEqual(['model', 'questions', 'state']);
    expect(seen[0]?.body.model).toBe('route-model');
    expect(seen[0]?.body.questions).toMatchObject({
      a: { type: 'choice', criteria: { yes: null, no: null } },
    });
    expect(out.answers).toEqual([
      { id: 'a', label: 'no', p: 0.9 },
      { id: 'b', label: 'y', p: null },
    ]);
    expect(out.usage).toEqual({ promptTokens: 40, completionTokens: 0, cachedTokens: 0 });
  });
  it('a choice outside the options and a missing answer give null', async () => {
    const out = await run(subqAdapter, {
      json: { answers: { a: { choice: 'maybe', probabilities: { maybe: 1 } } } },
    }).result;
    expect(out.answers.map((a) => a.label)).toEqual([null, null]);
    expect(out.usage).toBeNull();
  });
  it('4xx is rejected, 5xx unavailable', async () => {
    const e403 = await run(subqAdapter, { status: 403 }).result.catch((e: unknown) => e);
    expect((e403 as ProviderFailure).kind).toBe('rejected');
    const e529 = await run(subqAdapter, { status: 529 }).result.catch((e: unknown) => e);
    expect((e529 as ProviderFailure).kind).toBe('unavailable');
  });
});
