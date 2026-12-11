import type { ComponentProps } from 'react';
import { cx } from './cx.js';
import { toneClasses, type Tone } from './tone.js';

export type BadgeProps = ComponentProps<'span'> & { tone?: Tone };

export function Badge({ tone = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        toneClasses(tone),
        className,
      )}
      {...props}
    />
  );
}
