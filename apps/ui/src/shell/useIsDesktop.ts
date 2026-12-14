import { useSyncExternalStore } from 'react';

/** Tailwind `lg`: from this width the sidebar is fixed in the layout; below it is a drawer. */
const QUERY = '(min-width: 1024px)';

function subscribe(notify: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const list = window.matchMedia(QUERY);
  list.addEventListener('change', notify);
  return () => list.removeEventListener('change', notify);
}

const read = (): boolean =>
  typeof window.matchMedia === 'function' ? window.matchMedia(QUERY).matches : true;

export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}
