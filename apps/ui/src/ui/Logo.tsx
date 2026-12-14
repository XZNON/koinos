import { cx } from './cx.js';

/**
 * The Koinos mark: a rounded accent tile with two figures meeting in the middle (people and agents
 * in one room). Plain strokes so it stays legible at 16 px; colours are tokens, so it follows the
 * theme. Decorative: the wordmark beside it carries the name.
 */
export function LogoMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      aria-hidden
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={cx('shrink-0 text-accent', className)}
    >
      <rect width="24" height="24" rx="6" fill="currentColor" />
      <g
        fill="none"
        stroke="var(--color-on-accent)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M8 6v12" />
        <path d="M16.5 6.5 8 12l8.5 5.5" />
      </g>
    </svg>
  );
}

/** Mark plus the word, for the header and the signed-out screens. */
export function Wordmark({
  size = 20,
  className,
  wordClassName,
}: {
  size?: number;
  className?: string;
  wordClassName?: string;
}) {
  return (
    <span
      className={cx(
        'flex items-center gap-2 font-semibold tracking-tight text-ink-strong',
        className,
      )}
    >
      <LogoMark size={size} />
      <span className={wordClassName}>Koinos</span>
    </span>
  );
}
