import { MAX_ADDRESSED_AGENTS } from '@koinos/contracts';
import { ArrowUp, Check, Info, Lock, Sparkles } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { v7 } from 'uuid';
import type { FormEvent, KeyboardEvent } from 'react';
import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import { usePostChatMessage } from '../api/chat-queries.js';
import { ACT_AS_KEY } from '../api/demo.js';
import { sessionKey, useSession } from '../api/queries.js';
import { useHome, useRoomDetail } from '../api/places.js';
import {
  activeQuery,
  addressedIds,
  insertMention,
  mentionables,
  suggest,
  toggleSelection,
} from './mentions.js';
import { postGate } from './post-gate.js';
import { drainQueue } from './drain.js';
import {
  describeSendError,
  emptyQueue,
  keyForSend,
  nextToSend,
  queueReducer,
  type QueuedMessage,
} from './send-queue.js';
import { decideKey, isExactHighlight } from './composer-keys.js';
import { Button, IconButton, Select, cx } from '../ui/index.js';
import { IdName } from '../identity/index.js';

const MAX_HEIGHT = 200;
const LISTBOX_ID = 'agent-suggestions';

/** Composer with the agent picker (10 §2): type @name or select up to 3 agents; Home adds "about room…". */
export function Composer({ roomId, actorId }: { roomId: string; actorId: string }) {
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [aboutRoomId, setAboutRoomId] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const post = usePostChatMessage(roomId);
  const [queue, dispatch] = useReducer(queueReducer, emptyQueue);
  const sentKey = useRef<string | null>(null);
  const takenBack = useRef<QueuedMessage | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const queryClient = useQueryClient();
  useIsMutating({ mutationKey: ACT_AS_KEY }); // re-render when a switch starts or ends
  // Subscribes this component to the session so the gate below is re-read when a refetch lands.
  useSession();
  const gateNow = () => {
    const state = queryClient.getQueryState<{ actor: { id: string } }>(sessionKey);
    return postGate({
      switching: queryClient.isMutating({ mutationKey: ACT_AS_KEY }) > 0,
      session: state && {
        status: state.status,
        isInvalidated: state.isInvalidated,
        ...(state.data ? { actorId: state.data.actor.id } : {}),
      },
      composerActorId: actorId,
    });
  };
  const gate = gateNow();
  const detail = useRoomDetail(roomId);
  const home = useHome();

  const candidates = useMemo(() => (detail.data ? mentionables(detail.data) : []), [detail.data]);
  const ids = addressedIds(text, selected, candidates);
  const tooMany = ids.length > MAX_ADDRESSED_AGENTS;
  const query = activeQuery(text, caret);
  // Escape closes the list for this exact text before the caret; typing on reopens it.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listOpen = query !== null && text.slice(0, caret) !== closedFor;
  const suggestions = listOpen ? suggest(query, candidates) : [];
  const activeIndex = Math.min(active, Math.max(suggestions.length - 1, 0));
  // Only the highlighted agent counts: "@Front" with "Front End" highlighted picks, not sends.
  const exactMatch = isExactHighlight(query, suggestions, activeIndex);
  const isHome = detail.data?.kind === 'home';
  const aboutRooms = (home.data?.houses ?? [])
    .flatMap((h) => h.rooms)
    .filter((r) => r.access === 'direct');

  // The box grows with its text up to a cap, then scrolls.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  const pick = (index: number) => {
    const chosen = suggestions[index];
    if (!chosen) return;
    const next = insertMention(text, caret, chosen.name);
    setText(next.text);
    setCaret(next.caret);
    setActive(0);
    // The caret moves after React writes the new value.
    requestAnimationFrame(() => area.current?.setSelectionRange(next.caret, next.caret));
    area.current?.focus();
  };

  // The head of the queue posts when nothing is in flight; one at a time, in order (10 §3).
  const mutateAsync = post.mutateAsync;
  useEffect(() => {
    const next = nextToSend(queue, gate !== 'post');
    if (!next || sentKey.current === next.commandKey) return;
    sentKey.current = next.commandKey;
    dispatch({ type: 'started', commandKey: next.commandKey });
    inFlight.current = mutateAsync(next).then(
      () => {
        dispatch({ type: 'succeeded', commandKey: next.commandKey });
        return true;
      },
      (error: unknown) => {
        dispatch({ type: 'failed', commandKey: next.commandKey, error: describeSendError(error) });
        return false;
      },
    );
  }, [queue, mutateAsync, gate]);

  // Leaving the room: what is still queued posts in order after the one in flight, as the person who
  // wrote it only. The timer is cancelled when StrictMode's simulated unmount remounts at once.
  const drainTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (drainTimer.current) clearTimeout(drainTimer.current);
    return () => {
      drainTimer.current = setTimeout(() => {
        const { messages, phase } = queueRef.current;
        if (phase === 'failed' || messages.length === 0) return;
        const sending = phase === 'sending';
        void drainQueue({
          inFlight: sending ? inFlight.current : null,
          waiting: sending ? messages.slice(1) : messages,
          post: (m) => mutateAsync(m),
          sameActor: async () => {
            // A switch or reload settles by itself; wait for it (at most 15 s), then decide.
            for (let i = 0; i < 150; i += 1) {
              const g = gateNow();
              if (g !== 'wait') return g === 'post';
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
            return false;
          },
        });
      }, 0);
    };
  }, [mutateAsync, queryClient, actorId]);

  // Enter takes the text and its agents out of the box at once; later typing is never touched by a send.
  const send = () => {
    if (text.trim().length === 0 || tooMany) return;
    const payload = {
      body: text,
      addressedIds: ids,
      ...(isHome && aboutRoomId ? { aboutRoomId } : {}),
    };
    dispatch({
      type: 'enqueue',
      message: { commandKey: keyForSend(takenBack.current, payload, v7), ...payload },
    });
    takenBack.current = null;
    setText('');
    setSelected([]);
    setCaret(0);
  };

  const retry = () => {
    sentKey.current = null;
    dispatch({ type: 'retry' });
  };

  const takeBack = () => {
    const failed = queue.messages[0];
    if (!failed) return;
    dispatch({ type: 'discard', commandKey: failed.commandKey });
    // Sent again unchanged, it keeps its key: the server may already hold the first attempt (INV-24).
    takenBack.current = failed;
    sentKey.current = null;
    setText((cur) => (cur ? `${failed.body}\n${cur}` : failed.body));
    setSelected((cur) => [...new Set([...cur, ...failed.addressedIds])]);
    if (failed.aboutRoomId) setAboutRoomId(failed.aboutRoomId);
    area.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };

  // Enter sends (never a newline, even when nothing can be sent); Shift+Enter adds a line (10 §2).
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const decision = decideKey({
      key: event.key,
      shiftKey: event.shiftKey,
      isComposing: event.nativeEvent.isComposing,
      keyCode: event.keyCode,
      repeat: event.repeat,
      suggestionCount: suggestions.length,
      activeIndex,
      exactMatch,
    });
    if (decision.type === 'none') return;
    event.preventDefault();
    if (decision.type === 'ignore') return;
    if (decision.type === 'send') send();
    else if (decision.type === 'move') setActive(decision.index);
    else if (decision.type === 'pick') pick(decision.index);
    else setClosedFor(text.slice(0, caret));
  };

  return (
    <form onSubmit={submit} className="composer flex flex-col gap-2">
      {suggestions.length > 0 && (
        <ul
          id={LISTBOX_ID}
          role="listbox"
          aria-label="Agents"
          className="max-h-[min(12rem,25dvh)] overflow-y-auto overscroll-contain rounded-card border border-transparent bg-surface p-1 text-sm shadow-raised"
        >
          {suggestions.map((c, i) => (
            <li
              key={c.id}
              id={`${LISTBOX_ID}-${c.id}`}
              role="option"
              aria-selected={i === activeIndex}
              className={cx(
                'cursor-pointer rounded-control px-2 py-1 text-ink-strong transition-[background-color] duration-150 hover:bg-sunken',
                i === activeIndex && 'bg-accent-soft',
              )}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
            >
              @
              <IdName id={c.id} kind="agent" tag>
                {c.name}
              </IdName>
            </li>
          ))}
        </ul>
      )}
      {queue.messages.length > 0 && (
        <ul
          aria-label="Not yet posted"
          className="flex max-h-[25dvh] flex-col gap-1 overflow-y-auto overscroll-contain text-sm text-ink-muted"
        >
          {queue.messages.map((m, i) => {
            const failed = i === 0 && queue.phase === 'failed';
            return (
              <li
                key={m.commandKey}
                data-testid={failed ? 'unsent-failed' : 'unsent'}
                className={cx('flex flex-wrap items-baseline gap-x-2', failed && 'text-danger-ink')}
              >
                <span className="min-w-0 flex-1 truncate whitespace-pre-wrap">“{m.body}”</span>
                {failed ? (
                  <>
                    <span role="alert">
                      {queue.error} Retry will not post it twice. If you edit it, it may already
                      have been posted.
                    </span>
                    <Button size="sm" variant="secondary" onClick={retry}>
                      Retry
                    </Button>
                    <Button size="sm" variant="secondary" onClick={takeBack}>
                      Edit in box
                    </Button>
                  </>
                ) : (
                  <span>{i === 0 ? 'Sending…' : 'Waiting…'}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div
        data-tour="composer"
        className="composer-box rounded-container border border-field-line bg-composer"
      >
        <textarea
          ref={area}
          rows={1}
          aria-label="Message"
          aria-autocomplete="list"
          aria-controls={suggestions.length > 0 ? LISTBOX_ID : undefined}
          aria-activedescendant={
            suggestions.length > 0 && suggestions[activeIndex]
              ? `${LISTBOX_ID}-${suggestions[activeIndex].id}`
              : undefined
          }
          placeholder={candidates.length ? 'Write a message or use @…' : 'Write a message…'}
          className="block w-full max-h-[200px] min-h-10 min-w-0 resize-none bg-transparent px-2 py-1.5 text-sm text-ink-strong outline-none placeholder:text-ink-muted"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        />
        <div className="flex items-end justify-between gap-2">
          <div className="composer-tools flex min-w-0 flex-wrap items-center gap-2">
            {candidates.length > 0 && (
              <fieldset className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                <legend className="sr-only">Address agents</legend>
                <span className="text-ink-muted">Ask:</span>
                {candidates.map((c) => {
                  const on = selected.includes(c.id);
                  const full = !on && selected.length >= MAX_ADDRESSED_AGENTS;
                  return (
                    <Button
                      key={c.id}
                      variant={on ? 'primary' : 'secondary'}
                      size="sm"
                      aria-pressed={on}
                      disabled={full}
                      title={full ? `At most ${MAX_ADDRESSED_AGENTS} agents` : undefined}
                      onClick={() => setSelected((cur) => toggleSelection(cur, c.id))}
                      className="agent-pick rounded-full"
                    >
                      {on ? (
                        <Check aria-hidden size={14} absoluteStrokeWidth />
                      ) : (
                        <Sparkles aria-hidden size={14} absoluteStrokeWidth strokeWidth={1.5} />
                      )}
                      <span className="truncate">{c.name}</span>
                    </Button>
                  );
                })}
              </fieldset>
            )}
            {isHome && aboutRooms.length > 0 && (
              <label className="flex min-w-0 items-center gap-2 text-xs whitespace-nowrap text-ink-muted">
                About room
                <Select dense value={aboutRoomId} onChange={(e) => setAboutRoomId(e.target.value)}>
                  <option value="">None</option>
                  {aboutRooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </div>
          <IconButton
            type="submit"
            variant="primary"
            label="Send"
            disabled={text.trim().length === 0 || tooMany}
            className="send-action rounded-full"
            title="Send"
          >
            <ArrowUp aria-hidden size={16} strokeWidth={2} absoluteStrokeWidth />
          </IconButton>
        </div>
      </div>
      <p className="composer-hint text-center text-xs text-ink-muted">
        Enter to send, Shift+Enter for a new line
      </p>
      {detail.data && !detail.data.viewerCan.control && (
        <p
          data-testid="read-only-hint"
          className="flex items-center gap-1.5 text-xs text-ink-muted"
        >
          <Lock aria-hidden size={12} strokeWidth={1.5} absoluteStrokeWidth />
          Agents answer you read-only
        </p>
      )}
      {detail.data?.openHandoff?.state === 'pending_checkpoint' && (
        <p data-testid="paused-hint" className="flex items-center gap-1.5 text-xs text-warning-ink">
          <Info aria-hidden size={12} strokeWidth={1.5} absoluteStrokeWidth />
          New agent work is paused during the transfer
        </p>
      )}
      {tooMany && (
        <p role="alert" className="text-sm text-danger-ink">
          A message can address at most {MAX_ADDRESSED_AGENTS} agents.
        </p>
      )}
    </form>
  );
}
