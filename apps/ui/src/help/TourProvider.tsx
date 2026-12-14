import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useHome } from '../api/places.js';
import { Button, Card } from '../ui/index.js';
import './help.css';
import { usePresence } from './presence.js';
import { cardPosition, type Point } from './tour-placement.js';
import {
  stepPath,
  tourIdle,
  tourReduce,
  tourSteps,
  type TourAction,
  type TourState,
} from './tour-steps.js';

type TourApi = {
  active: boolean;
  start: () => void;
  next: () => void;
  previous: () => void;
  skip: () => void;
};

const noop = () => undefined;
const TourContext = createContext<TourApi>({
  active: false,
  start: noop,
  next: noop,
  previous: noop,
  skip: noop,
});

/** `start()` runs the tour; outside a provider it does nothing. */
export function useTour(): TourApi {
  return useContext(TourContext);
}

export function TourProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(
    (s: TourState, action: TourAction) => tourReduce(s, action),
    tourIdle,
  );
  const api = useMemo<TourApi>(
    () => ({
      active: state.active,
      start: () => dispatch('start'),
      next: () => dispatch('next'),
      previous: () => dispatch('previous'),
      skip: () => dispatch('skip'),
    }),
    [state.active],
  );
  return (
    <TourContext.Provider value={api}>
      {children}
      <TourCard state={state} api={api} />
    </TourContext.Provider>
  );
}

/**
 * A target counts only while it can be seen: not inside an inert subtree (the closed drawer below
 * `lg`) and with a box that overlaps the viewport. Otherwise the card shows its "not on screen" note.
 */
export function visibleTarget(el: Element | null): Element | null {
  if (!el) return null;
  if (el.closest('[inert]')) return null;
  const box = el.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return null;
  const inView = box.right > 0 && box.bottom > 0 && box.left < window.innerWidth;
  return inView ? el : null;
}

/** Marks the step's `data-tour` element with `data-tour-active` (CSS outline) while the step shows. */
function useTourTarget(target: string | undefined): Element | null {
  const [found, setFound] = useState<Element | null>(null);
  useEffect(() => {
    if (!target) {
      setFound(null);
      return;
    }
    let marked: Element | null = null;
    const apply = () => {
      const el = visibleTarget(document.querySelector(`[data-tour="${target}"]`));
      if (el === marked) return;
      marked?.removeAttribute('data-tour-active');
      marked = el;
      if (el) {
        el.setAttribute('data-tour-active', '');
        el.scrollIntoView?.({ block: 'nearest' });
      }
      setFound(el);
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['inert', 'data-state'],
    });
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
      marked?.removeAttribute('data-tour-active');
      setFound(null);
    };
  }, [target]);
  return found;
}

function TourCard({ state, api }: { state: TourState; api: TourApi }) {
  const navigate = useNavigate();
  const location = useLocation();
  const home = useHome();
  const rooms = useMemo(
    () =>
      (home.data?.houses ?? []).flatMap(({ rooms: list }) =>
        list.filter((room) => room.access === 'direct').map((room) => ({ id: room.id })),
      ),
    [home.data],
  );
  const firstRoomId = rooms[0]?.id;

  // The last step shown stays rendered while the card leaves.
  const lastIndex = useRef(0);
  if (state.active) lastIndex.current = state.index;
  const step = tourSteps[state.active ? state.index : lastIndex.current];
  const { mounted, leaving } = usePresence(state.active, 150);

  // Navigate when the step (or the first room) changes, never because the viewer moved on.
  const here = useRef(location);
  here.current = location;
  useEffect(() => {
    if (!state.active || !step) return;
    const path = stepPath(step, firstRoomId ? [{ id: firstRoomId }] : []);
    if (!path) return;
    const now = here.current;
    if (step.where.kind === 'room' && !step.where.panel && now.pathname.startsWith('/rooms/')) {
      return;
    }
    if (`${now.pathname}${now.search}` !== path) void navigate(path);
  }, [state.active, step, firstRoomId, navigate]);

  const targetEl = useTourTarget(state.active ? step?.target : undefined);
  const found = targetEl !== null;
  const card = useRef<HTMLElement>(null);
  const [pos, setPos] = useState<Point | null>(null);
  useEffect(() => {
    if (!state.active) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const box = (el: Element | null) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
      };
      const next = cardPosition(
        box(targetEl),
        box(document.querySelector('[data-tour="composer"]')),
        { width: window.innerWidth, height: window.innerHeight },
        card.current?.offsetHeight ?? 200,
      );
      setPos((old) => (old && old.left === next.left && old.top === next.top ? old : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    // The composer or the target can appear after the step shows.
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
      observer.disconnect();
    };
  }, [targetEl, state.active, state.index, mounted]);

  if (!mounted || !step) return null;
  const last = state.index >= tourSteps.length - 1 && state.active;
  return (
    <aside
      ref={card}
      aria-label="Guided tour"
      data-state={leaving ? 'closed' : 'open'}
      style={pos ? { left: pos.left, top: pos.top } : { right: 16, bottom: 16 }}
      className="fixed z-40 w-80 max-w-[calc(100vw-2rem)] help-card"
    >
      <Card className="p-4 shadow-raised">
        <p className="text-xs font-medium text-ink-muted">
          Step {lastIndex.current + 1} of {tourSteps.length}
        </p>
        <h2 className="mt-1 text-sm font-semibold text-ink-strong">{step.title}</h2>
        <p className="mt-1 text-sm text-ink" aria-live="polite">
          {step.text}
        </p>
        {state.active && !found && (
          <p className="mt-2 text-xs text-ink-muted">
            This part is not on screen yet. It appears once there is something to show.
          </p>
        )}
        <div className="mt-3 flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={api.skip}>
            Skip tour
          </Button>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={state.index === 0}
              onClick={api.previous}
            >
              Previous step
            </Button>
            <Button size="sm" onClick={api.next}>
              {last ? 'Finish tour' : 'Next step'}
            </Button>
          </div>
        </div>
      </Card>
    </aside>
  );
}
