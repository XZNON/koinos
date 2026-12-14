const OVERLAY = 'dialog, [aria-expanded="true"], [role="group"][data-state="open"]';

/**
 * Escape belongs to an open dialog or popover inside a room panel, not to the panel: below `lg`
 * the panel closes on Escape only when no overlay in it (a dialog, an expanded popover trigger or
 * the popover itself) holds the key press.
 */
export function escapeBelongsToOverlay(target: unknown): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null;
  return typeof el?.closest === 'function' && el.closest(OVERLAY) !== null;
}
