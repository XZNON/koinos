import { MAX_ADDRESSED_AGENTS } from '@koinos/contracts';
import { ArrowUp, Info, Lock } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { usePostChatMessage } from '../api/chat-queries.js';
import { useHome, useRoomDetail } from '../api/places.js';
import {
  activeQuery,
  addressedIds,
  insertMention,
  mentionables,
  suggest,
  toggleSelection,
} from './mentions.js';
import { Button, IconButton, Select } from '../ui/index.js';

const MAX_HEIGHT = 200;

/** Composer with the agent picker (10 §2): type @name or select up to 3 agents; Home adds "about room…". */
export function Composer({ roomId }: { roomId: string }) {
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [aboutRoomId, setAboutRoomId] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const post = usePostChatMessage(roomId);
  const detail = useRoomDetail(roomId);
  const home = useHome();

  const candidates = useMemo(() => (detail.data ? mentionables(detail.data) : []), [detail.data]);
  const ids = addressedIds(text, selected, candidates);
  const tooMany = ids.length > MAX_ADDRESSED_AGENTS;
  const query = activeQuery(text, caret);
  const suggestions = query === null ? [] : suggest(query, candidates);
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

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim().length === 0 || post.isPending || tooMany) return;
    post.mutate(
      { body: text, addressedIds: ids, ...(isHome && aboutRoomId ? { aboutRoomId } : {}) },
      {
        onSuccess: () => {
          setText('');
          setSelected([]);
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 border-t border-line bg-surface p-3">
      {candidates.length > 0 && (
        <fieldset className="flex flex-wrap items-center gap-1.5 text-xs">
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
                className="rounded-full"
              >
                {c.name}
              </Button>
            );
          })}
        </fieldset>
      )}
      {isHome && aboutRooms.length > 0 && (
        <label className="flex items-center gap-2 text-xs text-ink-muted">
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
      {suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label="Agents"
          className="max-h-48 overflow-y-auto overscroll-contain rounded-card border border-transparent bg-surface p-1 text-sm shadow-raised"
        >
          {suggestions.map((c) => (
            <li key={c.id} role="option" aria-selected={false}>
              <button
                type="button"
                className="w-full rounded-control px-2 py-1 text-left text-ink-strong transition-[background-color] duration-150 hover:bg-sunken"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = insertMention(text, caret, c.name);
                  setText(next.text);
                  setCaret(next.caret);
                  area.current?.focus();
                }}
              >
                @{c.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div
        data-tour="composer"
        className="flex items-end gap-2 rounded-container border border-field-line bg-surface p-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
      >
        <textarea
          ref={area}
          rows={1}
          aria-label="Message"
          placeholder="Write to the room. Use @ to ask an agent."
          className="max-h-[200px] min-h-9 min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-ink-strong outline-none placeholder:text-ink-muted"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        />
        <IconButton
          type="submit"
          variant="primary"
          label={post.isPending ? 'Sending…' : 'Send'}
          disabled={post.isPending || text.trim().length === 0 || tooMany}
          className="rounded-full"
        >
          <ArrowUp aria-hidden size={16} strokeWidth={2} absoluteStrokeWidth />
        </IconButton>
      </div>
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
      {post.isError && (
        <p role="alert" className="text-sm text-danger-ink">
          {post.error.message} Try again; sending twice will not post it twice.
        </p>
      )}
    </form>
  );
}
