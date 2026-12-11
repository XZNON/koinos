import { useEffect, useRef, type ComponentProps } from 'react';
import { cx } from './cx.js';

export type DialogProps = Omit<ComponentProps<'dialog'>, 'aria-label' | 'onClose'> & {
  /** The accessible name of the dialog (kept as `aria-label` so existing queries still match). */
  label: string;
  /** Called on Escape; the caller unmounts the dialog. */
  onClose: () => void;
};

/**
 * A modal native `<dialog className="koinos-dialog">`: opened with `showModal()` on mount (focus
 * moves into it, the page behind is inert) and removed by its caller. Escape asks the caller to
 * close rather than closing the element behind React's back. Margins are reset by the base layer,
 * so `m-auto` centres it.
 */
export function Dialog({ label, onClose, className, children, ...props }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={cx('koinos-dialog m-auto w-[calc(100%-2rem)] max-w-md text-sm', className)}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      {...props}
    >
      {children}
    </dialog>
  );
}
