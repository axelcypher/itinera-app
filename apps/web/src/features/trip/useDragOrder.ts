import { useRef, useState } from 'react';
import type { TripDetail, TripMutationResult } from '@itinera/shared';
import { reconcile, toContainers, type Containers } from './order';

type ApplyOrder = (current: TripDetail, next: Containers) => Promise<TripMutationResult | undefined>;

/**
 * The item order the planner shows during and right after a drag. While dragging, and until the
 * server has answered the drop, the local order wins; otherwise the cached trip does. Deriving the
 * order (instead of syncing it in an effect) avoids a frame where the dropped item snaps back.
 */
export function useDragOrder(trip: TripDetail, applyOrder: ApplyOrder) {
  const [localOrder, setLocalOrder] = useState<Containers | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  // A drop's late answer must not clear the local order of a newer drag.
  const dropToken = useRef(0);

  const containers = localOrder ? reconcile(trip, localOrder) : toContainers(trip);

  return {
    containers,
    activeId,
    start(itemId: string) {
      dropToken.current++;
      setLocalOrder(toContainers(trip));
      setActiveId(itemId);
    },
    /** Live preview while hovering other sections. */
    preview(next: Containers) {
      setLocalOrder(next);
    },
    drop(next: Containers) {
      setActiveId(null);
      const token = ++dropToken.current;
      const merged = reconcile(trip, next);
      setLocalOrder(merged);
      // Hand back to the cache once the server has answered (or the failure has been rolled back).
      void applyOrder(trip, merged).finally(() => {
        if (dropToken.current === token) setLocalOrder(null);
      });
    },
    cancel() {
      dropToken.current++;
      setActiveId(null);
      setLocalOrder(null);
    },
  };
}
