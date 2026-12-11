import type { ComponentProps } from 'react';
import { buttonBase, type ButtonVariant } from './Button.js';
import { cx } from './cx.js';

export type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label'> & {
  /** The accessible name; an icon-only button has no other. */
  label: string;
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  static?: boolean;
};

export function IconButton({
  label,
  variant = 'ghost',
  size = 'md',
  static: isStatic = false,
  type = 'button',
  className,
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      className={cx(buttonBase(variant, isStatic), size === 'sm' ? 'size-7' : 'size-8', className)}
      {...props}
    >
      {children}
    </button>
  );
}
