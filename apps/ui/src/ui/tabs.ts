import { cx } from './cx.js';

/** Row of link-based tabs. Switching tabs is a navigation: no animation. */
export const tabListClass = 'flex gap-1 border-b border-line';

/** Class for a tab link (`NavLink` className callback or a plain `<a>` with `aria-current`). */
export function tabClass(active: boolean, extra?: string): string {
  return cx(
    '-mb-px rounded-t-control border-b-2 px-3 py-2 text-sm',
    active
      ? 'border-accent font-semibold text-accent-ink'
      : 'border-transparent text-ink-muted hover:bg-sunken hover:text-ink-strong',
    extra,
  );
}
