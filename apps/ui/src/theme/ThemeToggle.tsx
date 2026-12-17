import type { MouseEvent } from 'react';
import { Moon, Sun } from 'lucide-react';
import { IconButton } from '../ui/index.js';
import { useTheme } from './useTheme.js';

/** Header button: flips the showing theme and remembers the choice. The icon shows the target. */
export function ThemeToggle() {
  const { resolved, toggle } = useTheme();
  const Icon = resolved === 'dark' ? Sun : Moon;
  const label = resolved === 'dark' ? 'Use light theme' : 'Use dark theme';

  // Capture just the two completed themes. Individual controls still switch instantly.
  function change(event: MouseEvent<HTMLButtonElement>) {
    if (
      !event.detail ||
      !document.startViewTransition ||
      !window.matchMedia('(prefers-reduced-motion: no-preference)').matches
    ) {
      toggle();
      return;
    }
    const { clientX: x, clientY: y } = event;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const root = document.documentElement;
    root.style.setProperty('--theme-center', x + 'px ' + y + 'px');
    root.style.setProperty('--theme-radius', Math.ceil(radius) + 'px');
    document.startViewTransition(toggle);
  }
  return (
    <IconButton label={label} title={label} onClick={change} static>
      <Icon aria-hidden size={17} strokeWidth={1.5} absoluteStrokeWidth />
    </IconButton>
  );
}
