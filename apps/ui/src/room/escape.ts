const OVERLAY = 'dialog, [role="dialog"], [data-overlay]';

/**
 * Escape belongs to an open dialog or popover inside a room panel, not to the panel: below `lg`
 * the panel closes on Escape only when no overlay in it (a dialog, an agent card or an open info popover,
 * which marks its root `data-overlay`) holds the key press.
 */
export function escapeBelongsToOverlay(target: unknown): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null;
  return typeof el?.closest === 'function' && el.closest(OVERLAY) !== null;
}
