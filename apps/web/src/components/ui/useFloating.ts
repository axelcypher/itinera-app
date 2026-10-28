import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { floatingPosition } from './floating';

// Off-screen until measured: unlike visibility:hidden this keeps the content focusable.
const UNPLACED: CSSProperties = { top: -10_000, left: -10_000 };

/**
 * Fixed-position placement of a portalled popup next to its anchor (below, or above when there is no
 * room), following scrolls and resizes. `onPlaced` runs right after the first placement, which is the
 * moment to move focus into the popup.
 */
export function useFloating(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  popupRef: RefObject<HTMLElement | null>,
  align: 'left' | 'right',
  maxHeight: number,
  onPlaced?: () => void,
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>(UNPLACED);

  const place = useCallback(() => {
    const anchor = anchorRef.current?.getBoundingClientRect();
    const popup = popupRef.current;
    if (!anchor || !popup) return;
    const pos = floatingPosition(
      anchor,
      { width: window.innerWidth, height: window.innerHeight },
      { width: popup.offsetWidth, height: popup.scrollHeight },
      align,
    );
    setStyle({ top: pos.top, bottom: pos.bottom, left: pos.left, maxHeight: Math.min(maxHeight, pos.maxHeight) });
  }, [anchorRef, popupRef, align, maxHeight]);

  useLayoutEffect(() => {
    if (!open) {
      setStyle(UNPLACED);
      return;
    }
    place();
    onPlaced?.();
    // onPlaced is a one-shot "just opened" hook; re-running it on identity changes would steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  return style;
}
