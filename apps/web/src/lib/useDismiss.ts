import { useEffect, type RefObject } from 'react';

export type DismissReason = 'outside' | 'escape';

/**
 * Calls `close` on a pointer down outside all of `refs` or on Escape, while `active`.
 * Several refs, because a popup rendered in a portal is not inside its trigger's DOM. The reason
 * tells callers whether focus should go back to the trigger (Escape) or stay where the user clicked.
 */
export function useDismiss(
  refs: RefObject<HTMLElement | null> | RefObject<HTMLElement | null>[],
  active: boolean,
  close: (reason: DismissReason) => void,
): void {
  useEffect(() => {
    if (!active) return;
    const list = Array.isArray(refs) ? refs : [refs];
    const onPointer = (event: PointerEvent) => {
      if (!list.some((ref) => ref.current?.contains(event.target as Node))) close('outside');
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close('escape');
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
    // The refs array is recreated each render; the refs inside are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, close]);
}
