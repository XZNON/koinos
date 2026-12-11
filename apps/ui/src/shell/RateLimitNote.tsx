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
    <div role="status" className="bg-yellow-100 px-4 py-1 text-xs">
      Slow down, retrying in {seconds}s
    </div>
  );
}
