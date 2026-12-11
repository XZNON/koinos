import type { MessageDto, PrincipalRef } from '@koinos/contracts';
import { Lock, MessageCircle } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useJudgmentFeed } from '../api/judgments.js';
import { useReplyRequests } from '../api/chat-queries.js';
import { useSession } from '../api/queries.js';
import { TimelineEvents } from './TimelineEvents.js';
import { ReplyChip } from './ReplyChip.js';
import { WhyPanel } from './WhyPanel.js';
import { answerLabel, attachAnswers } from './attach.js';
import { releaseLabel } from '../releases/release-label.js';
import { MESSAGE_ACTIONS } from './message-actions/index.js';
import { Avatar, Badge, EmptyState, cx, type Tone } from '../ui/index.js';
import { avatarKind } from './avatar-kind.js';
import { dayKey, dayLabel } from './day.js';

/** 10 §3: people by display name; agents carry a label; system is "Koinos". */
export function authorName(author: PrincipalRef): string {
  if (author.kind === 'system') return 'Koinos';
  if (author.actsFor) return `${author.displayName} for ${author.actsFor.displayName}`;
  return author.displayName;
}

const LABEL_TONE: Record<string, Tone> = {
  Agent: 'accent',
  External: 'info',
  Simulated: 'warning',
};

function labels(author: PrincipalRef): string[] {
  const out: string[] = [];
  if (author.kind === 'agent') out.push('Agent');
  if (author.kind === 'external_agent') out.push('Agent', 'External');
  if (author.simulated) out.push('Simulated');
  return out;
}

/** A message that arrived after the list first showed fades in and rises 8 px (motion-safe only). */
const ARRIVE =
  'transition-[opacity,translate] duration-200 ease-out starting:opacity-0 motion-safe:starting:translate-y-2';

export function Item({
  message,
  answerTo,
  own = false,
  fresh = false,
}: {
  message: MessageDto;
  answerTo?: string;
  /** Written by the viewer: sits right in an accent bubble. */
  own?: boolean;
  /** Arrived after the first load: fades in. */
  fresh?: boolean;
}) {
  const isAgent = message.author.kind === 'agent' || message.author.kind === 'external_agent';
  const time = new Date(message.createdAt);
  return (
    <div
      id={`message-${message.id}`}
      data-testid={answerTo ? 'answer' : 'message'}
      data-seq={message.seq}
      data-author-kind={message.author.kind}
      className={cx('flex scroll-mt-4 gap-2.5', own && 'flex-row-reverse', fresh && ARRIVE)}
    >
      <Avatar name={authorName(message.author)} kind={avatarKind(message.author)} size={28} />
      <div className={cx('flex min-w-0 max-w-2xl flex-col', own ? 'items-end' : 'items-start')}>
        {answerTo && (
          <p className="mb-0.5 text-xs text-ink-muted">
            {message.replyToId ? (
              <a
                href={`#message-${message.replyToId}`}
                className="hover:text-ink-strong hover:underline"
              >
                {answerLabel(answerTo)}
              </a>
            ) : (
              answerLabel(answerTo)
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span className="font-medium text-ink-strong">{authorName(message.author)}</span>
          {labels(message.author).map((label) => (
            <Badge key={label} tone={LABEL_TONE[label] ?? 'neutral'}>
              {label}
            </Badge>
          ))}
          <time
            dateTime={message.createdAt}
            title={time.toLocaleString()}
            className="text-ink-muted"
          >
            {time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </time>
        </div>
        {message.readOnly && message.author.kind === 'agent' && (
          <p data-testid="read-only-label" className="mt-1">
            <Badge>
              <Lock aria-hidden size={12} strokeWidth={2} absoluteStrokeWidth />
              Read-only
            </Badge>
          </p>
        )}
        {releaseLabel(message.release) && (
          <p data-testid="release-label" className="mt-1">
            <Badge tone="info">{releaseLabel(message.release)}</Badge>
          </p>
        )}
        <div
          className={cx(
            'mt-1 min-w-0 max-w-full text-sm text-ink-strong',
            own && 'rounded-container rounded-tr-control bg-accent-soft px-3 py-2',
            !own &&
              isAgent &&
              'rounded-container rounded-tl-control border border-transparent bg-app px-3 py-2 shadow-border',
          )}
        >
          <p className="break-words whitespace-pre-wrap">{message.body}</p>
          {message.author.kind === 'agent' && message.runId !== null && (
            <WhyPanel messageId={message.id} />
          )}
        </div>
        {(!answerTo || MESSAGE_ACTIONS.some((a) => a.onAnswers && a.appliesTo(message))) && (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {MESSAGE_ACTIONS.filter((a) => a.appliesTo(message) && (!answerTo || a.onAnswers)).map(
              (a) => (
                <a.component key={a.id} message={message} />
              ),
            )}
          </div>
        )}
      </div>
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
  // Messages present at first render are the initial load; only later ones animate in.
  const [initial] = useState(() => new Set(messages.map((m) => m.id)));
  const isFresh = (id: string) => !initial.has(id);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [count]);

  if (messages.length === 0) {
    return (
      <>
        <EmptyState icon={MessageCircle} title="Start the conversation">
          People talk here freely. Address an agent with @, a reply or the agent picker to get an
          answer.
        </EmptyState>
        <TimelineEvents roomId={roomId} />
      </>
    );
  }
  let lastDay = '';
  return (
    <>
      <ol className="flex flex-col gap-4 p-4" aria-label="Messages">
        {attachAnswers(messages).map(({ message, answers }) => {
          const day = dayKey(message.createdAt);
          const divider = day !== lastDay;
          lastDay = day;
          const asked = requests.get(message.id) ?? [];
          return (
            <Fragment key={message.id}>
              {divider && (
                <li className="flex items-center gap-3 text-xs text-ink-muted" role="presentation">
                  <span className="h-px flex-1 bg-line" />
                  {dayLabel(message.createdAt)}
                  <span className="h-px flex-1 bg-line" />
                </li>
              )}
              <li className="text-sm">
                <Item
                  message={message}
                  own={message.author.id === viewerId}
                  fresh={isFresh(message.id)}
                />
                {asked.length > 0 && (
                  <div
                    className={cx(
                      'mt-1.5 flex flex-wrap gap-1.5',
                      message.author.id === viewerId ? 'justify-end pr-9' : 'pl-9',
                    )}
                  >
                    {asked.map((request) => (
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
                  <ol className="mt-3 ml-3.5 flex flex-col gap-3 border-l-2 border-accent-soft pl-4">
                    {answers.map((answer) => (
                      <li key={answer.id}>
                        <Item
                          message={answer}
                          answerTo={authorName(message.author)}
                          fresh={isFresh(answer.id)}
                        />
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            </Fragment>
          );
        })}
        <div ref={end} />
      </ol>
      <TimelineEvents roomId={roomId} />
    </>
  );
}
