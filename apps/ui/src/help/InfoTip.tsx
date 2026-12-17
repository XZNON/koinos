import { Info } from 'lucide-react';
import { useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cx, IconButton } from '../ui/index.js';
import './help.css';
import { usePresence } from './presence.js';

/**
 * A small info button beside a screen or panel title. It opens an anchored popover with two or
 * three sentences and a "Learn more" link to a Help topic. Closes on Escape or an outside click and
 * returns focus to the button. Never opens by itself.
 */
export function InfoTip({
  screen,
  topic,
  children,
  className,
}: {
  /** Names the button: `About <screen>`. Keep reserved words out of it (see the UI README). */
  screen: string;
  /** A slug in `help/content.ts`. */
  topic: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { mounted, leaving } = usePresence(open, 150);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const popover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!mounted) return;
    const fit = () => {
      const anchor = root.current;
      const pop = popover.current;
      if (!anchor || !pop) return;
      const bounds = anchor.closest('.room-panel,main')?.getBoundingClientRect();
      const left = anchor.getBoundingClientRect().left;
      const offset = Math.min(
        0,
        (bounds?.right ?? window.innerWidth) - left - pop.offsetWidth - 12,
      );
      pop.style.left = Math.max((bounds?.left ?? 0) + 12 - left, offset) + 'px';
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [mounted]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  return (
    <span
      ref={root}
      data-overlay={mounted ? '' : undefined}
      className={cx('relative inline-flex', className)}
    >
      <IconButton
        ref={button}
        label={`About ${screen}`}
        size="sm"
        static
        aria-expanded={open}
        aria-controls={mounted ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Info aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
      </IconButton>
      {mounted && (
        <div
          id={id}
          ref={popover}
          data-state={leaving ? 'closed' : 'open'}
          role="group"
          aria-label={`About ${screen}`}
          className={cx(
            'absolute top-full left-0 z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] overscroll-contain rounded-card border border-transparent bg-surface p-3 text-sm font-normal text-ink shadow-raised',
            'help-pop',
          )}
        >
          <p>{children}</p>
          <Link
            to={`/help/${topic}`}
            onClick={() => setOpen(false)}
            className="mt-2 inline-block text-xs font-medium text-accent-ink underline underline-offset-2"
          >
            Learn more
          </Link>
        </div>
      )}
    </span>
  );
}
