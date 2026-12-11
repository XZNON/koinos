export type Rect = { left: number; top: number; right: number; bottom: number };
export type Size = { width: number; height: number };
export type Point = { left: number; top: number };

const MARGIN = 16;
const GAP = 8;
const CARD_WIDTH = 320;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/**
 * Where the fixed tour card sits (px from the viewport's top-left). With a target on screen the
 * card anchors to it: below it when the target is in the upper half of the viewport, above it
 * otherwise, aligned to the target's right edge and clamped inside the viewport (16 px margin).
 * Without a target it stays bottom-right, lifted above the composer when that is visible.
 */
export function cardPosition(
  target: Rect | null,
  composer: Rect | null,
  viewport: Size,
  cardHeight: number,
): Point {
  const width = Math.min(CARD_WIDTH, viewport.width - 2 * MARGIN);
  const maxLeft = viewport.width - MARGIN - width;
  const maxTop = viewport.height - MARGIN - cardHeight;
  const place = (left: number, top: number): Point => ({
    left: clamp(left, MARGIN, Math.max(MARGIN, maxLeft)),
    top: clamp(top, MARGIN, Math.max(MARGIN, maxTop)),
  });
  if (target) {
    const upper = (target.top + target.bottom) / 2 < viewport.height / 2;
    const top = upper ? target.bottom + GAP : target.top - GAP - cardHeight;
    return place(target.right - width, top);
  }
  const visible =
    composer !== null &&
    composer.bottom > 0 &&
    composer.top < viewport.height &&
    composer.right > 0 &&
    composer.left < viewport.width;
  if (composer && visible && composer.top < viewport.height - MARGIN) {
    const overlaps =
      composer.left < maxLeft + width && composer.right > maxLeft && composer.bottom > maxTop;
    if (overlaps) return place(maxLeft, composer.top - GAP - cardHeight);
  }
  return place(maxLeft, maxTop);
}
