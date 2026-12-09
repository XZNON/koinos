import { describe, expect, it } from 'vitest';
import { type ForgeHistory, type SyncedRouter, pathOf, syncHistory } from './history.js';

type Location = ForgeHistory['location'];
const at = (path: string): Location => {
  const url = new URL(path, 'http://x');
  return { pathname: url.pathname, search: url.search, hash: url.hash };
};

/** Two in-memory stand-ins that, like the real ones, notify listeners on every change. */
function setup(initial: string) {
  const historyListeners: ((u: Location) => void)[] = [];
  const routerListeners: ((s: { location: Location }) => void)[] = [];
  const pushes: string[] = [];
  const navigations: string[] = [];
  const history: ForgeHistory = {
    location: at(initial),
    push(to) {
      pushes.push(to);
      history.location = at(to);
      for (const l of historyListeners) l(history.location);
    },
    listen(l) {
      historyListeners.push(l);
      return () => historyListeners.splice(historyListeners.indexOf(l), 1);
    },
  };
  const router: SyncedRouter = {
    state: { location: at(initial) },
    subscribe(l) {
      routerListeners.push(l);
      return () => routerListeners.splice(routerListeners.indexOf(l), 1);
    },
    navigate(to) {
      navigations.push(to);
      router.state.location = at(to);
      for (const l of routerListeners) l({ location: router.state.location });
    },
  };
  return { history, router, pushes, navigations };
}

describe('Forge history sync', () => {
  it('starts the router at the page URL suffix (deep link)', () => {
    const { history } = setup('/actions/abc?x=1#top');
    expect(pathOf(history.location)).toBe('/actions/abc?x=1#top');
  });

  it('pushes a router navigation to the page history once, with no echo', () => {
    const { history, router, pushes, navigations } = setup('/home');
    syncHistory(router, history);
    void router.navigate('/rooms/r1');
    expect(pushes).toEqual(['/rooms/r1']);
    expect(navigations).toEqual(['/rooms/r1']);
  });

  it('navigates the router when the page history changes (back, forward, outside push)', () => {
    const { history, router, pushes, navigations } = setup('/home');
    syncHistory(router, history);
    history.push('/actions/a1');
    expect(navigations).toEqual(['/actions/a1']);
    expect(pushes).toEqual(['/actions/a1']);
    expect(pathOf(router.state.location)).toBe('/actions/a1');
  });

  it('stops syncing after the returned stop', () => {
    const { history, router, pushes } = setup('/home');
    const stop = syncHistory(router, history);
    stop();
    void router.navigate('/rooms/r1');
    expect(pushes).toEqual([]);
  });
});
