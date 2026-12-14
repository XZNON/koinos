export interface KeyInput {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  /** `KeyboardEvent.keyCode`: Safari confirms a composition with 229 and `isComposing: false`. */
  keyCode?: number;
  /** The key is held down and auto-repeating. */
  repeat?: boolean;
  /** Number of @ suggestions showing (0 when the list is closed). */
  suggestionCount: number;
  activeIndex: number;
  /** The text after the @ is already the whole name of the highlighted agent. */
  exactMatch: boolean;
}

export type KeyDecision =
  | { type: 'send' }
  | { type: 'move'; index: number }
  | { type: 'pick'; index: number }
  | { type: 'close' }
  /** Swallow the key (no default action, nothing else). */
  | { type: 'ignore' }
  | { type: 'none' };

const NONE: KeyDecision = { type: 'none' };

/**
 * What a keydown in the composer does (10 §2). Enter sends and never inserts a newline; Shift+Enter
 * is left to the browser; nothing happens during IME composition. With the @ list open, Up and Down
 * move, Enter and Tab pick, Escape closes, except that a fully typed name sends on Enter.
 */
export function decideKey(input: KeyInput): KeyDecision {
  if (input.isComposing || input.keyCode === 229 || input.key === 'Process') return NONE;
  // A held Enter must neither pick and then send, nor send twice.
  if (input.key === 'Enter' && input.repeat && !input.shiftKey) return { type: 'ignore' };
  const n = input.suggestionCount;
  const open = n > 0;
  const active = Math.min(Math.max(input.activeIndex, 0), Math.max(n - 1, 0));
  if (open) {
    if (input.key === 'ArrowDown') return { type: 'move', index: (active + 1) % n };
    if (input.key === 'ArrowUp') return { type: 'move', index: (active - 1 + n) % n };
    if (input.key === 'Escape') return { type: 'close' };
    if (input.key === 'Tab' && !input.shiftKey) return { type: 'pick', index: active };
  }
  if (input.key !== 'Enter' || input.shiftKey) return NONE;
  if (open && !input.exactMatch) return { type: 'pick', index: active };
  return { type: 'send' };
}

/** The typed query is the whole name of the highlighted suggestion (case-insensitive). */
export function isExactHighlight(
  query: string | null,
  suggestions: readonly { name: string }[],
  activeIndex: number,
): boolean {
  return query !== null && suggestions[activeIndex]?.name.toLowerCase() === query.toLowerCase();
}
