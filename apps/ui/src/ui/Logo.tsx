import { cx } from './cx.js';

/** Folded K. Each wing is visible down to favicon size. */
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
      <g fill="currentColor">
        <path d="M1 6Q1 1 6 1h2v17q0 5-5 5H1z" />
        <path d="M9 11 14.6 3.6Q16.4 1 19.4 1H24L16 12z" />
        <path opacity=".72" d="m9 11 7 1 8 11h-5q-3 0-4.8-2.7L9 13z" />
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
        'flex items-center gap-2 font-bold tracking-[-0.045em] text-ink-strong',
        className,
      )}
    >
      <LogoMark size={size} />
      <span className={wordClassName}>Koinos</span>
    </span>
  );
}
