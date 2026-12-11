export type Rect = { left: number; top: number; right: number; bottom: number };

export type CardSide = 'right' | 'left';

/** Tour card geometry: `fixed right-4 bottom-4 w-80` (16 px margins, 320 px wide). */
const MARGIN = 16;
const CARD_WIDTH = 320;

/**
 * Where the tour card sits. Bottom-right by default; bottom-left when the step's target would be
 * covered there. A missing target keeps the default.
 */
export function cardSide(
  target: Rect | null,
  viewport: { width: number; height: number },
  cardHeight: number,
): CardSide {
  if (!target) return 'right';
  const width = Math.min(CARD_WIDTH, viewport.width - 2 * MARGIN);
  const card: Rect = {
    left: viewport.width - MARGIN - width,
    right: viewport.width - MARGIN,
    top: viewport.height - MARGIN - cardHeight,
    bottom: viewport.height - MARGIN,
  };
  const overlaps =
    target.left < card.right &&
    target.right > card.left &&
    target.top < card.bottom &&
    target.bottom > card.top;
  return overlaps ? 'left' : 'right';
}
