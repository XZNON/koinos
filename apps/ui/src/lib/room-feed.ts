import type { EventDto } from '@koinos/contracts';
import { nextCursor } from './merge-feed.js';
import { type PollStatus, type Timers, createPoller } from './poll.js';

/**
 * One feed poller per room per tab (issue #76). Before this, the chat, the reply chips, the
 * advisories, the timeline and two panels each polled `GET /rooms/:id/events` on their own, so one
 * room cost four to six requests every 2 s. Every consumer now subscribes here: the room is read
 * once from seq 0, a late subscriber is replayed what is held, and live events go to everyone.
 */
export interface FeedSource {
  events(
    roomId: string,
    after: number,
    limit?: number,
  ): Promise<{ items: EventDto[]; hasMore: boolean }>;
}

export interface FeedListener {
  /** `replay` is true for events already in the feed when the listener joined or the first catch-up. */
  onEvents(events: readonly EventDto[], replay: boolean): void;
  onStatus?(status: PollStatus): void;
}

export interface FeedHubOptions {
  isVisible?: () => boolean;
  isNotFound?: (error: unknown) => boolean;
  timers?: Timers;
  /** How long a feed outlives its last listener, so a remount does not read the room again. */
  graceMs?: number;
}

interface Feed {
  events: EventDto[];
  listeners: Set<FeedListener>;
  status: PollStatus;
  caughtUp: boolean;
  stop(): void;
  teardown: unknown;
}

const PAGE = 500;

export function createFeedHub(options: FeedHubOptions = {}) {
  const feeds = new WeakMap<FeedSource, Map<string, Feed>>();
  const timers: Timers = options.timers ?? {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
  };
  const graceMs = options.graceMs ?? 3_000;
  const isVisible = options.isVisible ?? (() => document.visibilityState === 'visible');
  const isNotFound = options.isNotFound ?? (() => false);

  function open(source: FeedSource, roomId: string, byRoom: Map<string, Feed>): Feed {
    let cursor = 0;
    const feed: Feed = {
      events: [],
      listeners: new Set(),
      status: 'live',
      caughtUp: false,
      stop: () => undefined,
      teardown: undefined,
    };
    const poller = createPoller({
      immediate: true,
      timers,
      isVisible,
      isNotFound,
      onStatus(status) {
        feed.status = status;
        for (const listener of [...feed.listeners]) listener.onStatus?.(status);
      },
      async run() {
        for (;;) {
          const page = await source.events(roomId, cursor, PAGE);
          if (page.items.length > 0) {
            const replay = !feed.caughtUp;
            feed.events.push(...page.items.filter((e) => e.seq > cursor));
            for (const listener of [...feed.listeners]) listener.onEvents(page.items, replay);
          }
          cursor = nextCursor(cursor, page.items);
          if (!page.hasMore) break;
        }
        feed.caughtUp = true;
      },
    });
    feed.stop = () => {
      poller.stop();
      byRoom.delete(roomId);
    };
    poller.start();
    return feed;
  }

  return {
    /** Joins the room's feed; returns the unsubscribe. */
    subscribe(source: FeedSource, roomId: string, listener: FeedListener): () => void {
      let byRoom = feeds.get(source);
      if (!byRoom) {
        byRoom = new Map();
        feeds.set(source, byRoom);
      }
      let feed = byRoom.get(roomId);
      if (!feed) {
        feed = open(source, roomId, byRoom);
        byRoom.set(roomId, feed);
      }
      const joined = feed;
      if (joined.teardown !== undefined) {
        timers.clear(joined.teardown);
        joined.teardown = undefined;
      }
      joined.listeners.add(listener);
      if (joined.events.length > 0) listener.onEvents(joined.events, true);
      if (joined.status !== 'live') listener.onStatus?.(joined.status);
      return () => {
        joined.listeners.delete(listener);
        if (joined.listeners.size > 0 || joined.teardown !== undefined) return;
        joined.teardown = timers.set(() => {
          if (joined.listeners.size === 0) joined.stop();
          joined.teardown = undefined;
        }, graceMs);
      };
    },
  };
}
