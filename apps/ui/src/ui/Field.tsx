import { cloneElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { cx } from './cx.js';
import { describedBy } from './describedBy.js';
import { fieldClass } from './fieldClass.js';

/**
 * A label wrapping only its text and the control, so `getByLabel` and screen readers name the control
 * by the label text alone. Hint and error sit outside the label and are linked with
 * `aria-describedby`. Pass one control element as the child (`Input`, `Textarea`, `Select`).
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
  children: ReactElement<{ 'aria-describedby'?: string; 'aria-invalid'?: boolean }>;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={cx('flex flex-col gap-1 text-sm', className)}>
      <label className="flex flex-col gap-1">
        <span className="font-medium text-ink-strong">{label}</span>
        {cloneElement(children, {
          'aria-describedby': describedBy(
            children.props['aria-describedby'],
            hint ? hintId : false,
            error ? errorId : false,
          ),
          'aria-invalid': error ? true : children.props['aria-invalid'],
        })}
      </label>
      {hint && (
        <span id={hintId} className="text-xs text-ink-muted">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} role="alert" className="text-xs text-danger-ink">
          {error}
        </span>
      )}
    </div>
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
