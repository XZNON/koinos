import { Clock } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { throttle } from '../lib/throttle.js';

/**
 * Shown while the API has told this tab to slow down (429). Every poll waits for the same time,
 * so the countdown is what the tab will really do (issue #76).
 */
export function RateLimitNote() {
  const active = useSyncExternalStore(
    (cb) => throttle.subscribe(cb),
    () => throttle.waitMs() > 0,
  );
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      tick((n) => n + 1);
    }, 1_000);
    return () => {
      clearInterval(id);
    };
  }, [active]);
  const seconds = Math.ceil(throttle.waitMs() / 1000);
  if (seconds <= 0) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-line bg-warning-soft px-4 py-1.5 text-xs text-warning-ink"
    >
      <Clock aria-hidden size={14} strokeWidth={1.5} absoluteStrokeWidth className="shrink-0" />
      Slow down, retrying in {seconds}s
    </div>
  );
}
