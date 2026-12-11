import type { ComponentProps, ReactNode } from 'react';
import { cx } from './cx.js';
import { fieldClass } from './fieldClass.js';

/**
 * A label that wraps its control, so `getByLabel` and screen readers find it by the label text.
 * Pass the control as the child (`Input`, `Textarea`, `Select`).
 */
export function Field({
  label,
  hint,
  error,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cx('flex flex-col gap-1 text-sm', className)}>
      <span className="font-medium text-ink-strong">{label}</span>
      {children}
      {hint && <span className="text-xs text-ink-muted">{hint}</span>}
      {error && (
        <span role="alert" className="text-xs text-danger-ink">
          {error}
        </span>
      )}
    </label>
  );
}

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={fieldClass(false, cx('w-full', className))} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={fieldClass(false, cx('min-h-20 w-full', className))} {...props} />;
}

/** Native `<select>`; `dense` is the compact header size. */
export function Select({
  dense = false,
  className,
  ...props
}: ComponentProps<'select'> & { dense?: boolean }) {
  return <select className={fieldClass(dense, cx(!dense && 'w-full', className))} {...props} />;
}
