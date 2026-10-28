/** Where a popup goes next to its trigger: below if it fits, otherwise above, always inside the viewport. */
export interface FloatingPosition {
  top?: number;
  bottom?: number;
  left: number;
  maxHeight: number;
  placement: 'below' | 'above';
}

const GAP = 4;
const MARGIN = 8;

export function floatingPosition(
  trigger: { top: number; bottom: number; left: number; right: number },
  viewport: { width: number; height: number },
  popup: { width: number; height: number },
  align: 'left' | 'right',
): FloatingPosition {
  const below = viewport.height - trigger.bottom - GAP - MARGIN;
  const above = trigger.top - GAP - MARGIN;
  const placement = popup.height <= below || below >= above ? 'below' : 'above';
  const preferredLeft = align === 'right' ? trigger.right - popup.width : trigger.left;
  const left = Math.min(Math.max(MARGIN, preferredLeft), Math.max(MARGIN, viewport.width - popup.width - MARGIN));
  return placement === 'below'
    ? { top: trigger.bottom + GAP, left, maxHeight: below, placement }
    : { bottom: viewport.height - trigger.top + GAP, left, maxHeight: above, placement };
}
