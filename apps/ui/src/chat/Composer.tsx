import { MAX_ADDRESSED_AGENTS } from '@koinos/contracts';
import { useMemo, useRef, useState } from 'react';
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
    <form onSubmit={submit} className="flex flex-col gap-2 border-t border-gray-200 p-3">
      {candidates.length > 0 && (
        <fieldset className="flex flex-wrap items-center gap-2 text-xs">
          <legend className="sr-only">Address agents</legend>
          <span className="text-gray-600">Ask:</span>
          {candidates.map((c) => {
            const on = selected.includes(c.id);
            const full = !on && selected.length >= MAX_ADDRESSED_AGENTS;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                disabled={full}
                title={full ? `At most ${MAX_ADDRESSED_AGENTS} agents` : undefined}
                onClick={() => setSelected((cur) => toggleSelection(cur, c.id))}
                className={`rounded-full border px-2 py-0.5 ${on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300'} disabled:opacity-50`}
              >
                {c.name}
              </button>
            );
          })}
        </fieldset>
      )}
      {isHome && aboutRooms.length > 0 && (
        <label className="flex items-center gap-2 text-xs text-gray-600">
          About room
          <select
            value={aboutRoomId}
            onChange={(e) => setAboutRoomId(e.target.value)}
            className="rounded border border-gray-300 px-1 py-0.5"
          >
            <option value="">None</option>
            {aboutRooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {detail.data && !detail.data.viewerCan.control && (
        <p data-testid="read-only-hint" className="text-xs text-gray-600">
          Agents answer you read-only
        </p>
      )}
      {detail.data?.openHandoff?.state === 'pending_checkpoint' && (
        <p data-testid="paused-hint" className="text-xs text-amber-800">
          New agent work is paused during the transfer
        </p>
      )}
      <textarea
        ref={area}
        aria-label="Message"
        className="min-h-16 rounded border border-gray-300 p-2 text-sm"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setCaret(e.target.selectionStart);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
      />
      {suggestions.length > 0 && (
        <ul role="listbox" aria-label="Agents" className="rounded border border-gray-200 text-sm">
          {suggestions.map((c) => (
            <li key={c.id} role="option" aria-selected={false}>
              <button
                type="button"
                className="w-full px-2 py-1 text-left hover:bg-gray-100"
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
      {tooMany && (
        <p role="alert" className="text-sm text-red-700">
          A message can address at most {MAX_ADDRESSED_AGENTS} agents.
        </p>
      )}
      {post.isError && (
        <p role="alert" className="text-sm text-red-700">
          {post.error.message} Try again; sending twice will not post it twice.
        </p>
      )}
      <button
        type="submit"
        disabled={post.isPending || text.trim().length === 0 || tooMany}
        className="self-end rounded bg-gray-900 px-3 py-1 text-sm text-white disabled:opacity-50"
      >
        {post.isPending ? 'Sending…' : 'Send'}
      </button>
    </form>
  );
}
