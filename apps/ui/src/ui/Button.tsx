import type { ComponentProps } from 'react';
import { cx } from './cx.js';
import { Spinner } from './Spinner.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'primary-action border-transparent bg-accent text-on-accent hover:bg-accent-strong',
  secondary: 'secondary-action border-edge bg-control text-ink-strong hover:bg-control-hover',
  ghost: 'border-transparent text-ink hover:bg-sunken hover:text-ink-strong',
  danger: 'border-transparent bg-danger text-on-danger hover:bg-danger-strong',
};

export const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-2.5 text-xs',
  md: 'h-9 gap-2 px-3.5 text-sm',
};

/** Shared by Button and IconButton: transitions name their properties, press scale needs `enabled:` and motion-safe. */
export function buttonBase(variant: ButtonVariant, isStatic: boolean): string {
  return cx(
    'inline-flex shrink-0 items-center justify-center rounded-control border font-medium whitespace-nowrap',
    'transition-[scale,background-color,color,box-shadow] duration-150 ease-out',
    'disabled:cursor-not-allowed disabled:opacity-50',
    !isStatic && 'motion-safe:enabled:active:scale-[0.96]',
    VARIANTS[variant],
  );
}

export type ButtonProps = ComponentProps<'button'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Opts out of the press scale. */
  static?: boolean;
  /** Disables the button and shows a spinner; the label stays so the accessible name does not change. */
  loading?: boolean;
};

export function Button({
  variant = 'secondary',
  size = 'md',
  static: isStatic = false,
  loading = false,
  type = 'button',
  className,
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(buttonBase(variant, isStatic), SIZES[size], className)}
      {...props}
    >
      {loading && <Spinner size={14} />}
      {children}
    </button>
  );
}
