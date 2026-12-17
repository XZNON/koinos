import type { ComponentProps } from 'react';
import { cx } from './cx.js';

export type CardProps = ComponentProps<'div'> & {
  /** Lifts the ring on hover; for a card that is itself a link target. */
  interactive?: boolean;
};

/**
 * Raised surface: a shadow ring in place of a gray border, 14px radius. Nest a control (10px) inside
 * `p-1`, or a card inside a container (18px) with `p-1`, so radii stay concentric.
 */
export function Card({ interactive = false, className, ...props }: CardProps) {
  return (
    <div
      className={cx(
        'rounded-card border border-transparent bg-surface shadow-border',
        interactive && 'transition-[box-shadow] duration-150 ease-out hover:shadow-border-hover',
        className,
      )}
      {...props}
    />
  );
}

/** A Card with the standard 16px padding. */
export function Panel({ className, ...props }: CardProps) {
  return <Card className={cx('p-4', className)} {...props} />;
}
