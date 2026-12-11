import { useEffect, useState } from 'react';

/** Keeps an element mounted for `ms` after `active` turns false, so its exit animation can run. */
export function usePresence(active: boolean, ms: number): { mounted: boolean; leaving: boolean } {
  const [mounted, setMounted] = useState(active);
  useEffect(() => {
    if (active) {
      setMounted(true);
      return;
    }
    const timer = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return { mounted: active || mounted, leaving: !active && mounted };
}
