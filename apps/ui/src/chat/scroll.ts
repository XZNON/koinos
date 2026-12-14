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
