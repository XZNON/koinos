import { Moon, Sun } from 'lucide-react';
import { IconButton } from '../ui/index.js';
import { useTheme } from './useTheme.js';

/** Header button: flips the showing theme and remembers the choice. The icon shows the target. */
export function ThemeToggle() {
  const { resolved, toggle } = useTheme();
  const Icon = resolved === 'dark' ? Sun : Moon;
  return (
    <IconButton
      label={resolved === 'dark' ? 'Use light theme' : 'Use dark theme'}
      onClick={toggle}
      static
    >
      <Icon aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
    </IconButton>
  );
}
