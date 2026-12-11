import { AlertTriangle, Info, type LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cx } from '../ui/index.js';

const LOOK = {
  info: { box: 'bg-info-soft text-info-ink', icon: Info },
  warning: { box: 'bg-warning-soft text-warning-ink', icon: AlertTriangle },
  danger: { box: 'bg-danger-soft text-danger-ink', icon: AlertTriangle },
} satisfies Record<string, { box: string; icon: LucideIcon }>;

/**
 * A toned notice with an icon (waiting, recovering, transfer, queued-for, late result, stale). The
 * wording is the caller's and comes from the spec; the icon is decorative.
 */
export function Callout({
  tone = 'warning',
  className,
  children,
  ...props
}: ComponentProps<'div'> & { tone?: keyof typeof LOOK }) {
  const { box, icon: Icon } = LOOK[tone];
  return (
    <div
      className={cx('flex items-start gap-2 rounded-card p-3 text-sm', box, className)}
      {...props}
    >
      <Icon
        aria-hidden
        size={16}
        strokeWidth={1.5}
        absoluteStrokeWidth
        className="mt-0.5 shrink-0"
      />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">{children}</div>
    </div>
  );
}
