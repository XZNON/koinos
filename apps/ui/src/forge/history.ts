/**
 * The part of the `history` object from `view.createHistory()` that the sync uses. The bridge types it
 * as history v4 (`listen(location)`); v5 passes `{ location }`. Both are accepted.
 */
type Location = { pathname: string; search: string; hash: string };

export interface ForgeHistory {
  location: Location;
  push(to: string): void;
  listen(listener: (update: Location) => void): () => void;
}

/** The part of a React Router data router that the sync uses. */
export interface SyncedRouter {
  state: { location: ForgeHistory['location'] };
  subscribe(listener: (state: { location: ForgeHistory['location'] }) => void): () => void;
  navigate(to: string): unknown;
}

export const pathOf = (location: ForgeHistory['location']): string =>
  `${location.pathname}${location.search}${location.hash}`;

/**
 * Keeps the Jira page URL suffix and the memory router in step (10 §6). A change is forwarded only
 * when the other side is not already at that path, so a push never echoes back. Returns the stop.
 */
export function syncHistory(router: SyncedRouter, history: ForgeHistory): () => void {
  const stopRouter = router.subscribe((state) => {
    const next = pathOf(state.location);
    if (next !== pathOf(history.location)) history.push(next);
  });
  const stopHistory = history.listen((update: Location & { location?: Location }) => {
    const next = pathOf(update.location ?? update);
    if (next !== pathOf(router.state.location)) void router.navigate(next);
  });
  return () => {
    stopRouter();
    stopHistory();
  };
}
