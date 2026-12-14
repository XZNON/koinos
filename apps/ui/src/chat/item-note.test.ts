import type { EventDto, MessageDto } from '@koinos/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiClientContext } from '../api/context.js';
import type { ApiClient } from '../api/client.js';
import { EMPTY_JUDGMENTS, applyJudgmentEvents } from '../judgments/feed.js';
import { Item } from './MessageList.js';

const ROOM = '11111111-1111-4111-8111-111111111111';
const MSG = '22222222-2222-4222-8222-222222222222';
const JUDGMENT = '33333333-3333-4333-8333-333333333333';

const agent = { id: 'a', kind: 'agent', displayName: 'Planner', simulated: false, actsFor: null };
const message = {
  id: MSG,
  roomId: ROOM,
  seq: 5,
  author: agent,
  realPrincipalId: 'a',
  body: 'We retry every second.',
  runId: null,
  replyToId: '44444444-4444-4444-8444-444444444444',
  viewerCan: { recordDecision: false },
  createdAt: '2026-12-10T00:00:00.000Z',
} as unknown as MessageDto;

function render(answerTo?: string, answerQuote?: string): string {
  const queryClient = new QueryClient();
  const event = {
    seq: 9,
    kind: 'judgment.decided',
    payload: {
      judgmentId: JUDGMENT,
      op: 'conflict_warning',
      subjectKind: 'message',
      subjectId: MSG,
      label: 'conflicts',
      p: 0.99,
      refs: [
        {
          decisionId: '55555555-5555-4555-8555-555555555555',
          decisionRevisionId: '66666666-6666-4666-8666-666666666666',
          key: 'retry-rule',
          revNo: 2,
        },
      ],
    },
  } as unknown as EventDto;
  queryClient.setQueryData(['judgments', ROOM], applyJudgmentEvents(EMPTY_JUDGMENTS, [event]));
  return renderToString(
    createElement(
      ApiClientContext.Provider,
      { value: {} as ApiClient },
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(Item, {
          message,
          ...(answerTo ? { answerTo } : {}),
          ...(answerQuote ? { answerQuote } : {}),
        }),
      ),
    ),
  );
}

describe('conflict note on agent messages (S12b)', () => {
  it('shows under a top-level agent message', () => {
    expect(render()).toContain('Advisory · May conflict with retry-rule v2');
  });

  it('shows under an agent answer attached to its question', () => {
    const html = render('Ana');
    expect(html).toContain('Advisory · May conflict with retry-rule v2');
    // The agent keeps its label, and the answer gets no "Record decision" action.
    expect(html).toContain('Agent');
    expect(html).not.toContain('Record decision');
  });
});

describe('answer label with the quoted question (#108)', () => {
  const REPLY = '44444444-4444-4444-8444-444444444444';

  it('keeps "Answer to <requester>", adds the quote and links both to the question', () => {
    const html = render('Ana', 'Does it have\nstep-free access?');
    expect(html).toContain('Answer to Ana');
    expect(html).toContain('data-testid="answer-quote"');
    expect(html).toContain('&quot;Does it have step-free access?&quot;');
    expect(html.split(`href="#message-${REPLY}"`).length).toBe(3);
    expect(html).toContain('data-testid="answer"');
  });

  it('cuts a long question in the quote', () => {
    const html = render('Ana', 'word '.repeat(60));
    expect(html).toContain('…&quot;');
    expect(html).not.toContain('word '.repeat(30));
  });
});
