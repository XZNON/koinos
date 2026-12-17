import {
  ArrowUpRight,
  Building2,
  CircleHelp,
  Hash,
  House,
  Inbox,
  Lock,
  Search,
  Settings,
  Shield,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useHome } from '../api/places.js';
import { useSession } from '../api/queries.js';
import { Button, IconButton, cx } from '../ui/index.js';
import { destinations } from './destinations.js';

const icons = {
  House: Building2,
  Home: House,
  Room: Hash,
  Private: Lock,
  Inbox,
  Help: CircleHelp,
  Settings,
  Admin: Shield,
};

/** Native modal keeps focus inside and restores it to the invoking control, including the composer. */
export function Jump({ disabled }: { disabled: boolean }) {
  const modal = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const navigate = useNavigate();
  const home = useHome();
  const session = useSession();
  const results = open
    ? destinations(home.data?.houses ?? [], session.data?.isAdmin ?? false, query)
    : [];
  const active = Math.min(cursor, results.length - 1);
  const chosen = results[active];

  const show = () => {
    setQuery('');
    setCursor(0);
    setOpen(true);
    modal.current?.showModal();
    search.current?.focus();
  };
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        disabled ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'k'
      )
        return;
      if (!modal.current?.open && document.querySelector('dialog[open], [data-overlay]')) return;
      event.preventDefault();
      if (event.repeat) return;
      if (modal.current?.open) modal.current.close();
      else show();
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [disabled]);
  useEffect(() => {
    if (open)
      modal.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active, query]);
  const visit = (to: string) => {
    modal.current?.close();
    void navigate(to);
  };
  return (
    <>
      <Button
        static
        variant="ghost"
        className="jump-trigger"
        onClick={show}
        aria-label="Jump to"
        aria-keyshortcuts="Control+k Meta+k"
        aria-haspopup="dialog"
      >
        <Search aria-hidden size={16} absoluteStrokeWidth strokeWidth={1.5} />
        <span className="hidden md:block">Jump to…</span>
        <kbd className="hidden md:block">
          {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
            ? '⌘ K'
            : 'Ctrl K'}
        </kbd>
      </Button>
      <dialog
        ref={modal}
        className="jump-window"
        aria-label="Jump to"
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === modal.current) modal.current?.close();
        }}
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-3 text-ink-muted">
          <Search aria-hidden size={18} absoluteStrokeWidth strokeWidth={1.5} />
          <input
            ref={search}
            className="min-w-0 flex-1 bg-transparent text-ink-strong placeholder:text-ink-muted outline-none"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-label="Find a destination"
            aria-controls="jump-list"
            aria-activedescendant={chosen ? 'jump-' + active : undefined}
            placeholder="Find a room, house or page…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !chosen) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                visit(chosen.to);
              }
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                setCursor(
                  (active + (event.key === 'ArrowUp' ? -1 : 1) + results.length) % results.length,
                );
              }
            }}
          />
          <IconButton label="Exit search" onClick={() => modal.current?.close()}>
            <X aria-hidden size={16} />
          </IconButton>
        </div>
        <ul
          id="jump-list"
          role="listbox"
          aria-label="Destinations"
          className="max-h-[50dvh] overflow-y-auto overscroll-contain p-2"
        >
          {results.map(({ name, kind, to, context }, i) => {
            const Icon = icons[kind];
            return (
              <li
                key={to}
                role="option"
                aria-selected={active === i}
                id={'jump-' + i}
                onClick={() => visit(to)}
                className={cx(
                  'flex cursor-pointer items-center gap-3 rounded-control px-3 py-2.5 text-sm',
                  active === i ? 'bg-accent-soft text-accent-ink' : 'hover:bg-sunken',
                )}
              >
                <Icon
                  aria-hidden
                  className="shrink-0"
                  size={16}
                  absoluteStrokeWidth
                  strokeWidth={1.5}
                />
                <span className="truncate font-medium">{name}</span>
                <span className="ml-auto truncate text-xs">
                  {context ?? (kind === 'House' ? 'House' : 'Page')}
                </span>
                {active === i && <ArrowUpRight aria-hidden className="shrink-0" size={16} />}
              </li>
            );
          })}
        </ul>
        {!chosen && (
          <p role="status" className="px-4 pb-5 text-center text-sm text-ink-muted">
            No matching rooms or pages
          </p>
        )}
        <div className="border-t border-line bg-app px-5 py-3 text-xs text-ink-muted">
          ↑ ↓ Navigate · Enter to go · Esc to leave
        </div>
      </dialog>
    </>
  );
}
