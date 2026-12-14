/** Within this many pixels of the end counts as "at the bottom". */
export const NEAR_BOTTOM_PX = 80;

export interface ScrollBox {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

export function isNearBottom(box: ScrollBox, threshold: number = NEAR_BOTTOM_PX): boolean {
  return box.scrollHeight - box.scrollTop - box.clientHeight <= threshold;
}

/** New messages pull the view down only for a viewer already at the bottom or who sent them. */
export function followNewest(input: { nearBottom: boolean; newestIsOwn: boolean }): boolean {
  return input.nearBottom || input.newestIsOwn;
}

/**
 * Whether the reader still follows the newest message after a scroll event. Only a move upwards
 * may end following: content that grew after a programmatic scroll to the end raises
 * `scrollHeight` and leaves `scrollTop` where it was, which must not look like the reader left.
 */
export function followAfterScroll(input: {
  box: ScrollBox;
  lastTop: number;
  following: boolean;
}): boolean {
  if (isNearBottom(input.box)) return true;
  return input.box.scrollTop < input.lastTop ? false : input.following;
}
