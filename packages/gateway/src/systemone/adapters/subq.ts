import { postJson } from './http.js';
import {
  isProbability,
  noAnswers,
  type AdapterInput,
  type AdapterOutput,
  type SystemOneAdapter,
} from './types.js';

const INSTRUCTIONS = (id: string): string =>
  `Answer the question with id "${id}" in the state. Choose exactly one option.`;

/**
 * Each Koinos question is a `choice` question of the Decisions API; the shared `state` is the
 * list of `{id, prompt}`. Mapping from https://docs.subq.ai/markdown/endpoints/decisions-api.md:
 * request `{model, state, questions: {<id>: {type: 'choice', instructions, criteria: {<option>: null}}}}`;
 * response `answers.<id>.{choice, probabilities}` (`p` = the probability of `choice`) and
 * `usage.{input_tokens, output_tokens}`. A choice outside the options gives null for that
 * question; a missing or invalid probability gives `p: null` (no probability, no judgment shown).
 */
export const subqAdapter: SystemOneAdapter = async (
  input: AdapterInput,
): Promise<AdapterOutput> => {
  const { resolved, questions } = input;
  const body = {
    model: resolved.route.model,
    state: questions.map((q) => ({ id: q.id, prompt: q.prompt })),
    questions: Object.fromEntries(
      questions.map((q) => [
        q.id,
        {
          type: 'choice',
          instructions: INSTRUCTIONS(q.id),
          criteria: Object.fromEntries(q.options.map((o) => [o, null])),
        },
      ]),
    ),
  };
  const { json, status, requestId } = await postJson(input, '/systemone', body);
  const root = json as {
    answers?: Record<string, { choice?: unknown; probabilities?: Record<string, unknown> }>;
    usage?: { input_tokens?: unknown; output_tokens?: unknown };
  } | null;
  const answers = noAnswers(questions).map((blank, i) => {
    const q = questions[i];
    const a = root?.answers?.[blank.id];
    if (!q || !a || typeof a.choice !== 'string' || !q.options.includes(a.choice)) return blank;
    const p = a.probabilities?.[a.choice];
    return { id: blank.id, label: a.choice, p: isProbability(p) ? p : null };
  });
  const u = root?.usage;
  const usage =
    typeof u?.input_tokens === 'number' && typeof u.output_tokens === 'number'
      ? { promptTokens: u.input_tokens, completionTokens: u.output_tokens, cachedTokens: 0 }
      : null;
  return { answers, usage, status, requestId };
};
