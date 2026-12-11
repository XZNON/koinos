import { LoaderCircle } from 'lucide-react';
import { cx } from './cx.js';

/** Decorative; pair it with text that says what is loading. Static under reduced motion. */
export function Spinner({ className, size = 16 }: { className?: string; size?: number }) {
  return (
    <LoaderCircle
      aria-hidden
      size={size}
      strokeWidth={2}
      absoluteStrokeWidth
      className={cx('shrink-0 motion-safe:animate-spin', className)}
    />
  );
}
