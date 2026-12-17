import type { MessageDto, PrincipalRef } from '@koinos/contracts';
import { ArrowDown, Lock, MessageCircleMore, Sparkles } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useJudgmentFeed } from '../api/judgments.js';
import { useReplyRequests } from '../api/chat-queries.js';
import { useSession } from '../api/queries.js';
import { TimelineEvents } from './TimelineEvents.js';
import { ReplyChip } from './ReplyChip.js';
import { WhyPanel } from './WhyPanel.js';
import { answerLabel, arrivalLine, attachAnswers, quoteOf } from './attach.js';
import { releaseLabel } from '../releases/release-label.js';
import { MESSAGE_ACTIONS } from './message-actions/index.js';
import { Avatar, Badge, Button, cx, type Tone } from '../ui/index.js';
import { IdName, identityStyle, useIdentity } from '../identity/index.js';
import { avatarKind } from './avatar-kind.js';
import { dayKey, dayLabel } from './day.js';
import { continuesGroup, type GroupEntry } from './group.js';
import { gutterTime } from './time.js';
import { followAfterScroll, followNewest } from './scroll.js';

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

/** Hover, keyboard focus and touch all reveal the row toolbar and the grouped time. */
const REVEAL =
  'opacity-0 transition-[opacity] duration-150 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100';

/** On touch the toolbar is always visible: a third grid column at the right end of the first line, bare and muted, so it covers no text and adds no line. */
export const TOUCH_FLOW =
  '[@media(hover:none)]:static [@media(hover:none)]:col-start-3 [@media(hover:none)]:row-start-1 [@media(hover:none)]:-my-2 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:self-start [@media(hover:none)]:border-transparent [@media(hover:none)]:bg-transparent [@media(hover:none)]:px-0 [@media(hover:none)]:shadow-none';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * One message row, Slack style (10 §3): a 36 px gutter with the avatar, then the author, labels and
 * time on one line, then the text. A `grouped` row drops the avatar and header (the author stays as
 * screen-reader text; the time shows in the gutter on hover or focus). Actions sit in a toolbar at
 * the top right; notes and chips stay in the flow.
 */
export function Item({
  message,
  answerTo,
  answerToAuthor,
  answerQuote,
  grouped = false,
  fresh = false,
}: {
  message: MessageDto;
  answerTo?: string;
  /** Who asked, so their name carries their colour. */
  answerToAuthor?: PrincipalRef;
  /** The question's body, shown as a one-line quote next to the label. */
  answerQuote?: string;
  /** Continues the previous row's author group: no avatar, no header. */
  grouped?: boolean;
  /** Arrived after the first load: fades in. */
  fresh?: boolean;
}) {
  const name = authorName(message.author);
  const identity = useIdentity(message.author.id, message.author.kind);
  const agentRow = message.author.kind === 'agent' || message.author.kind === 'external_agent';
  const actions = MESSAGE_ACTIONS.filter((a) => a.appliesTo(message) && (!answerTo || a.onAnswers));
  const toolbar = actions.filter((a) => a.placement === 'toolbar');
  const flow = actions.filter((a) => a.placement !== 'toolbar');
  const time = formatTime(message.createdAt);
  const fullTime = new Date(message.createdAt).toLocaleString();
  return (
    <div
      id={`message-${message.id}`}
      data-testid={answerTo ? 'answer' : 'message'}
      data-seq={message.seq}
      data-author-kind={message.author.kind}
      className={cx(
        'group/row relative grid scroll-mt-4 grid-cols-[36px_minmax(0,1fr)] gap-x-3 [@media(hover:none)]:grid-cols-[36px_minmax(0,1fr)_auto] px-4 transition-[background-color] duration-150 hover:bg-sunken focus-within:bg-sunken',
        grouped ? 'py-0.5' : 'pt-3 pb-1',
        fresh && ARRIVE,
      )}
    >
      {grouped ? (
        <time
          dateTime={message.createdAt}
          title={fullTime}
          className={cx(
            'pt-1 text-right text-[11px] leading-5 text-ink-muted tabular-nums',
            REVEAL,
          )}
        >
          {gutterTime(message.createdAt)}
        </time>
      ) : (
        <Avatar name={name} id={message.author.id} kind={avatarKind(message.author)} size={36} />
      )}
      <div className="relative min-w-0">
        {agentRow && (
          <span
            aria-hidden
            data-testid="agent-strip"
            style={identityStyle(identity, true)}
            className={`id-tex id-tex-${identity.pattern} absolute inset-y-[-2px] -left-[10px] w-1.5 rounded-full`}
          />
        )}
        {answerTo && (
          <div className="mb-0.5 text-xs text-ink-muted">
            {message.replyToId ? (
              <a
                href={`#message-${message.replyToId}`}
                className="hover:text-ink-strong hover:underline"
              >
                <AnswerLabel name={answerTo} author={answerToAuthor} />
              </a>
            ) : (
              <AnswerLabel name={answerTo} author={answerToAuthor} />
            )}
            {answerQuote && message.replyToId && (
              <a
                href={`#message-${message.replyToId}`}
                data-testid="answer-quote"
                className="ml-1.5 italic hover:text-ink-strong hover:underline"
              >
                {`"${quoteOf(answerQuote)}"`}
              </a>
            )}
          </div>
        )}
        {grouped ? (
          <span className="sr-only">{name}</span>
        ) : (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm leading-5">
            <IdName id={message.author.id} kind={message.author.kind} tag className="font-semibold">
              {name}
            </IdName>
            {labels(message.author).map((label) => (
              <Badge key={label} tone={LABEL_TONE[label] ?? 'neutral'}>
                {label}
              </Badge>
            ))}
            <time dateTime={message.createdAt} title={fullTime} className="text-xs text-ink-muted">
              {time}
            </time>
          </div>
        )}
        {message.readOnly && message.author.kind === 'agent' && (
          <div data-testid="read-only-label" className="mt-1">
            <Badge>
              <Lock aria-hidden size={12} strokeWidth={2} absoluteStrokeWidth />
              Read-only
            </Badge>
          </div>
        )}
        {releaseLabel(message.release) && (
          <div data-testid="release-label" className="mt-1">
            <Badge tone="info">{releaseLabel(message.release)}</Badge>
          </div>
        )}
        <div className="min-w-0 max-w-full text-[15px] leading-6 text-ink-strong">
          <p className="break-words whitespace-pre-wrap">{message.body}</p>
          {message.author.kind === 'agent' && message.runId !== null && (
            <WhyPanel messageId={message.id} />
          )}
        </div>
        {flow.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {flow.map((a) => (
              <a.component key={a.id} message={message} />
            ))}
          </div>
        )}
      </div>
      {toolbar.length > 0 && (
        <div
          role="toolbar"
          aria-label="Row tools"
          className={cx(
            'absolute top-0 right-4 flex -translate-y-1/2 items-center gap-1 rounded-control border border-edge bg-control px-1 shadow-raised',
            TOUCH_FLOW,
            REVEAL,
          )}
        >
          {toolbar.map((a) => (
            <a.component key={a.id} message={message} />
          ))}
        </div>
      )}
    </div>
  );
}

/** "Answer to <name>" with the name in the asker's colour; the text stays "Answer to <name>". */
function AnswerLabel({ name, author }: { name: string; author?: PrincipalRef }) {
  if (!author) return <>{answerLabel(name)}</>;
  return (
    <>
      {answerLabel('')}
      <IdName id={author.id} kind={author.kind}>
        {name}
      </IdName>
    </>
  );
}

function entryOf(message: MessageDto, interrupted: boolean): GroupEntry {
  return {
    authorId: message.author.id,
    createdAt: message.createdAt,
    interrupted,
    authorLabelled: labels(message.author).length > 0,
    labelled:
      (message.readOnly === true && message.author.kind === 'agent') ||
      releaseLabel(message.release) !== null,
  };
}

export function MessageList({
  messages,
  roomId: roomIdProp,
  scroller = null,
  hasAgents = false,
}: {
  messages: MessageDto[];
  roomId?: string;
  /**
   * The scrolling ancestor, as an element held in state: a parent's ref is attached after this
   * component's first layout effects, so a ref object would still be null on the first load.
   */
  scroller?: HTMLElement | null;
  hasAgents?: boolean;
}) {
  const roomId = messages[0]?.roomId ?? roomIdProp ?? '';
  const requests = useReplyRequests(roomId);
  useJudgmentFeed(roomId);
  const viewerId = useSession().data?.actor.id ?? '';
  // Messages present at first render are the initial load; only later ones animate in.
  const [initial] = useState(() => new Set(messages.map((m) => m.id)));
  const isFresh = (id: string) => !initial.has(id);

  // Follow the newest message only from near the bottom or after the viewer's own send.
  const near = useRef(true);
  const lastTop = useRef(0);
  const seenNewest = useRef<string | null>(null);
  const [behind, setBehind] = useState(false);
  const newest = messages[messages.length - 1];
  const content = useRef<HTMLDivElement>(null);
  const scrollToEnd = (smooth: boolean) => {
    if (!scroller) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
    scroller.scrollTo?.({
      top: scroller.scrollHeight,
      behavior: smooth && !calm ? 'smooth' : 'auto',
    });
    lastTop.current = scroller.scrollTop;
  };
  useEffect(() => {
    if (!scroller) return;
    const onScroll = () => {
      near.current = followAfterScroll({
        box: scroller,
        lastTop: lastTop.current,
        following: near.current,
      });
      lastTop.current = scroller.scrollTop;
      setBehind(!near.current);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    // Content that grows after the first paint (chips, notes, events) or a resized box (window,
    // composer) keeps a viewer who was at the bottom there, and leaves one who scrolled up alone.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (near.current) scrollToEnd(false);
          });
    observer?.observe(scroller);
    if (content.current) observer?.observe(content.current);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, [scroller]);
  useLayoutEffect(() => {
    if (!scroller || !newest || newest.id === seenNewest.current) return;
    const first = seenNewest.current === null;
    seenNewest.current = newest.id;
    if (
      first ||
      followNewest({ nearBottom: near.current, newestIsOwn: newest.author.id === viewerId })
    ) {
      scrollToEnd(false);
      near.current = true;
      setBehind(false);
    } else {
      setBehind(true);
    }
  });

  if (messages.length === 0) {
    return (
      <div ref={content} className="empty-thread">
        <div className="thread-intro">
          <div className="thread-art" aria-hidden>
            <span>
              <Sparkles size={23} absoluteStrokeWidth strokeWidth={1.5} />
            </span>
            <span>
              <MessageCircleMore size={36} absoluteStrokeWidth strokeWidth={2} />
            </span>
            <Sparkles size={18} absoluteStrokeWidth strokeWidth={1.5} />
          </div>
          <h2 className="display text-ink-strong">Start the conversation</h2>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-ink-muted">
            {hasAgents ? (
              <>
                Write a message below. To ask an agent, type{' '}
                <strong className="text-accent-ink">@</strong> or choose one in the composer.
              </>
            ) : (
              'Write your first message below.'
            )}
          </p>
        </div>
        <TimelineEvents roomId={roomId} />
      </div>
    );
  }
  let lastDay = '';
  let previous: GroupEntry | null = null;
  return (
    <div ref={content}>
      <ol className="flex flex-col py-3" aria-label="Messages">
        {attachAnswers(messages).map(({ message, answers, arrivals }) => {
          const day = dayKey(message.createdAt);
          const divider = day !== lastDay;
          lastDay = day;
          const asked = requests.get(message.id) ?? [];
          const entry = entryOf(
            message,
            asked.length > 0 || answers.length > 0 || arrivals.length > 0,
          );
          const grouped = !divider && continuesGroup(previous, entry);
          previous = entry;
          return (
            <Fragment key={message.id}>
              {divider && (
                <li
                  className="flex items-center gap-3 px-4 pt-3 pb-1 text-xs text-ink-muted"
                  role="presentation"
                >
                  <span className="h-px flex-1 bg-line" />
                  {dayLabel(message.createdAt)}
                  <span className="h-px flex-1 bg-line" />
                </li>
              )}
              <li className="text-sm">
                <Item message={message} grouped={grouped} fresh={isFresh(message.id)} />
                {asked.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 pr-4 pl-16">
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
                  <ol
                    aria-label="Answers"
                    className="mt-1 mb-1 ml-[34px] flex flex-col border-l-2 border-field-line"
                  >
                    {answers.map((answer) => (
                      <li key={answer.id}>
                        <Item
                          message={answer}
                          answerTo={authorName(message.author)}
                          answerToAuthor={message.author}
                          answerQuote={message.body}
                          fresh={isFresh(answer.id)}
                        />
                      </li>
                    ))}
                  </ol>
                )}
              </li>
              {arrivals.map((arrival) => (
                <li
                  key={arrival.answer.id}
                  data-testid="answer-arrival"
                  className="flex flex-wrap items-baseline gap-x-2 py-1 pr-4 pl-16 text-xs text-ink-muted"
                >
                  <span className="min-w-0 break-words">{arrivalLine(arrival)}</span>
                  <a
                    href={`#message-${arrival.answer.id}`}
                    className="shrink-0 text-accent-ink underline underline-offset-2"
                  >
                    Jump to answer
                  </a>
                </li>
              ))}
            </Fragment>
          );
        })}
      </ol>
      <TimelineEvents roomId={roomId} />
      {behind && (
        <div className="pointer-events-none sticky bottom-3 h-0">
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2">
            <Button
              variant="secondary"
              size="sm"
              className="pointer-events-auto rounded-full shadow-raised"
              onClick={() => {
                scrollToEnd(true);
              }}
            >
              <ArrowDown aria-hidden size={14} strokeWidth={2} absoluteStrokeWidth />
              Jump to latest
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
