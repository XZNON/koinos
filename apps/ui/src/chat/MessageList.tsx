import type { MessageDto, PrincipalRef } from '@koinos/contracts';
import { useEffect, useRef } from 'react';
import { useJudgmentFeed } from '../api/judgments.js';
import { useReplyRequests } from '../api/chat-queries.js';
import { useSession } from '../api/queries.js';
import { TimelineEvents } from './TimelineEvents.js';
import { ReplyChip } from './ReplyChip.js';
import { WhyPanel } from './WhyPanel.js';
import { answerLabel, attachAnswers } from './attach.js';
import { releaseLabel } from '../releases/release-label.js';
import { MESSAGE_ACTIONS } from './message-actions/index.js';

/** 10 §3: people by display name; agents carry a label; system is "Koinos". */
export function authorName(author: PrincipalRef): string {
  if (author.kind === 'system') return 'Koinos';
  if (author.actsFor) return `${author.displayName} for ${author.actsFor.displayName}`;
  return author.displayName;
}

function labels(author: PrincipalRef): string[] {
  const out: string[] = [];
  if (author.kind === 'agent') out.push('Agent');
  if (author.kind === 'external_agent') out.push('Agent', 'External');
  if (author.simulated) out.push('Simulated');
  return out;
}

export function Item({ message, answerTo }: { message: MessageDto; answerTo?: string }) {
  return (
    <div
      id={`message-${message.id}`}
      data-testid={answerTo ? 'answer' : 'message'}
      data-seq={message.seq}
      data-author-kind={message.author.kind}
    >
      {answerTo && <p className="text-xs text-gray-500">{answerLabel(answerTo)}</p>}
      <div className="flex items-baseline gap-2 text-xs text-gray-600">
        <span className="font-medium text-gray-900">{authorName(message.author)}</span>
        {labels(message.author).map((label) => (
          <span key={label} className="rounded bg-gray-100 px-1">
            {label}
          </span>
        ))}
        <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString()}</time>
      </div>
      {message.readOnly && message.author.kind === 'agent' && (
        <p data-testid="read-only-label" className="text-xs font-medium text-gray-700">
          Read-only
        </p>
      )}
      {releaseLabel(message.release) && (
        <p data-testid="release-label" className="text-xs font-medium text-gray-700">
          {releaseLabel(message.release)}
        </p>
      )}
      <p className="whitespace-pre-wrap">{message.body}</p>
      {message.author.kind === 'agent' && message.runId !== null && (
        <WhyPanel messageId={message.id} />
      )}
      {(!answerTo || MESSAGE_ACTIONS.some((a) => a.onAnswers && a.appliesTo(message))) && (
        <div className="mt-1 flex flex-wrap gap-2">
          {MESSAGE_ACTIONS.filter((a) => a.appliesTo(message) && (!answerTo || a.onAnswers)).map(
            (a) => (
              <a.component key={a.id} message={message} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

export function MessageList({
  messages,
  roomId: roomIdProp,
}: {
  messages: MessageDto[];
  roomId?: string;
}) {
  const end = useRef<HTMLDivElement>(null);
  const count = messages.length;
  const roomId = messages[0]?.roomId ?? roomIdProp ?? '';
  const requests = useReplyRequests(roomId);
  useJudgmentFeed(roomId);
  const viewerId = useSession().data?.actor.id ?? '';
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [count]);

  if (messages.length === 0) {
    return (
      <>
        <p className="p-6 text-sm text-gray-500">
          People talk here freely. Address an agent with @, a reply or the agent picker to get an
          answer.
        </p>
        <TimelineEvents roomId={roomId} />
      </>
    );
  }
  return (
    <>
      <ol className="flex flex-col gap-3 p-4" aria-label="Messages">
        {attachAnswers(messages).map(({ message, answers }) => (
          <li key={message.id} className="text-sm">
            <Item message={message} />
            {(requests.get(message.id) ?? []).length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {(requests.get(message.id) ?? []).map((request) => (
                  <ReplyChip
                    key={request.id}
                    request={request}
                    viewerId={viewerId}
                    answerId={answers.find((a) => a.author.id === request.agent.id)?.id}
                  />
                ))}
              </div>
            )}
            {answers.length > 0 && (
              <ol className="ml-4 mt-2 flex flex-col gap-2 border-l border-gray-200 pl-3">
                {answers.map((answer) => (
                  <li key={answer.id}>
                    <Item message={answer} answerTo={authorName(message.author)} />
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
        <div ref={end} />
      </ol>
      <TimelineEvents roomId={roomId} />
    </>
  );
}
