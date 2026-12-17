import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from './cx.js';

/** Icon, a title, one line and an optional action. Callers pass the spec's wording (10 §4.1). */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-col items-center gap-2 px-6 py-10 text-center', className)}>
      <span className="empty-emblem flex size-12 items-center justify-center rounded-container bg-accent-soft text-accent-ink">
        <Icon aria-hidden size={20} strokeWidth={1.5} absoluteStrokeWidth />
      </span>
      <p className="text-base font-semibold tracking-tight text-ink-strong">{title}</p>
      {children && <p className="max-w-sm text-sm text-ink-muted">{children}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}
