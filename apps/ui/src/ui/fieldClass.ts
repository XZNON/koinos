import { cx } from './cx.js';

/** Inputs keep a real border (3:1 contrast); the focus ring comes from the base layer. */
export function fieldClass(dense = false, extra?: string): string {
  return cx(
    'rounded-control border border-field-line bg-surface text-ink-strong placeholder:text-ink-muted',
    'aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-50',
    dense ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-sm',
    extra,
  );
}
