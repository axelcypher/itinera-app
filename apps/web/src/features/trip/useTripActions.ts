import { useMemo } from 'react';
import type {
  CreateItemInput,
  Item,
  LodgingLegChoice,
  LodgingLegPatch,
  TravelMode,
  TripDetail,
  UpdateItemInput,
  UpdateSectionInput,
  UpdateTripInput,
} from '@itinera/shared';
import { useToast } from '../../components/ui/Toast';
import { api } from '../../lib/api';
import { useOptimisticTrip, useTripMutation } from '../../lib/queries';
import { applyContainers, changedSections, moveToSection, sortByTime, toContainers, type Containers } from './order';

const clearedMinutes: Pick<Item, 'legMinutes' | 'legMinutesTo' | 'legMinutesMode'> = {
  legMinutes: null,
  legMinutesTo: null,
  legMinutesMode: null,
};

/** A lodging leg's choices after a change, as the server stores them: a value set with its leg, cleared with it. */
export function patchedLegChoice(choice: LodgingLegChoice, patch: LodgingLegPatch): LodgingLegChoice {
  const next = { ...choice };
  if (patch.legMode !== undefined) {
    const set = !!patch.legMode;
    Object.assign(next, { legMode: patch.legMode, legFrom: set ? patch.from : null, legTo: set ? patch.to : null });
  }
  if (patch.legMinutes !== undefined) {
    const set = !!patch.legMinutes;
    Object.assign(next, {
      legMinutes: patch.legMinutes,
      legMinutesFrom: set ? patch.from : null,
      legMinutesTo: set ? patch.to : null,
      legMinutesMode: set ? patch.legMinutesMode : null,
    });
  }
  return next;
}

/** The trip edits used across the planner, each applied optimistically where that is safe. */
export function useTripActions(tripId: string) {
  const mutate = useTripMutation(tripId);
  const optimistic = useOptimisticTrip(tripId);
  const toast = useToast();

  return useMemo(() => {
    const applyOrder = (current: TripDetail, next: Containers) => {
      const sections = changedSections(current, next);
      if (sections.length === 0) return Promise.resolve(undefined);
      optimistic((t) => applyContainers(t, next));
      return mutate(() => api.reorderItems(tripId, { sections }));
    };

    return {
      mutate,
      updateTrip: (patch: UpdateTripInput) => mutate(() => api.updateTrip(tripId, patch)),
      updateSection: (sectionId: string, patch: UpdateSectionInput) => mutate(() => api.updateSection(tripId, sectionId, patch)),
      /** Starts or renames (null: ends) the stage at a day, shown at once: its header appears or goes with it. */
      setStageTitle: (sectionId: string, stageTitle: string | null) => {
        optimistic((t) => ({ ...t, sections: t.sections.map((s) => (s.id === sectionId ? { ...s, stageTitle } : s)) }));
        return mutate(() => api.updateSection(tripId, sectionId, { stageTitle }));
      },
      deleteSection: (sectionId: string) => mutate(() => api.deleteSection(tripId, sectionId)),
      addItem: (sectionId: string, input: CreateItemInput) => mutate(() => api.createItem(tripId, sectionId, input)),
      updateItem: (itemId: string, patch: UpdateItemInput) => {
        optimistic((t) => ({
          ...t,
          sections: t.sections.map((s) => ({ ...s, items: s.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) })),
        }));
        return mutate(() => api.updateItem(tripId, itemId, patch));
      },
      /**
       * Sets (null: clears) the travel time of the leg from this place to `to` in `mode`: the leg as the
       * planner shows it, which the time stays bound to even if the server's order has moved on.
       */
      setLegMinutes: (itemId: string, minutes: number | null, to: string, mode: TravelMode) => {
        const leg = minutes ? { legMinutes: minutes, legMinutesTo: to, legMinutesMode: mode } : null;
        optimistic((t) => ({
          ...t,
          sections: t.sections.map((s) => ({
            ...s,
            items: s.items.map((i) => (i.id === itemId ? { ...i, ...(leg ?? clearedMinutes) } : i)),
          })),
        }));
        return mutate(() => api.updateItem(tripId, itemId, leg ?? { legMinutes: null }));
      },
      /**
       * Sets (null: clears) the mode or the travel time of a day's leg from (`start`) or to (`end`) its
       * lodging, for the leg as the planner shows it (`patch.from`, `patch.to`).
       */
      setLodgingLeg: (sectionId: string, side: 'start' | 'end', patch: LodgingLegPatch) => {
        const key = side === 'start' ? 'startLeg' : 'endLeg';
        optimistic((t) => ({
          ...t,
          sections: t.sections.map((s) => (s.id === sectionId ? { ...s, [key]: patchedLegChoice(s[key], patch) } : s)),
        }));
        return mutate(() => api.updateSection(tripId, sectionId, { [key]: patch }));
      },
      /** Removes at once; the server keeps the item for a day, so the toast can bring it back. */
      deleteItem: async (itemId: string, label: string) => {
        optimistic((t) => ({ ...t, sections: t.sections.map((s) => ({ ...s, items: s.items.filter((i) => i.id !== itemId) })) }));
        const result = await mutate(() => api.deleteItem(tripId, itemId));
        if (result) {
          // Only the latest deletion can be undone: restoring an older one first would put it at an
          // index computed after the newer deletion.
          toast.info(
            `„${label}" entfernt`,
            { label: 'Rückgängig', onClick: () => void mutate(() => api.restoreItem(tripId, itemId)) },
            'undo-delete',
          );
        }
        return result;
      },
      applyOrder,
      moveItem: (current: TripDetail, itemId: string, targetSectionId: string) =>
        applyOrder(current, moveToSection(current, itemId, targetSectionId)),
      sortDayByTime: (current: TripDetail, sectionId: string) => {
        const containers = toContainers(current);
        const section = current.sections.find((s) => s.id === sectionId);
        if (!section) return Promise.resolve(undefined);
        return applyOrder(current, { ...containers, [sectionId]: sortByTime(section.items).map((i) => i.id) });
      },
    };
  }, [mutate, optimistic, toast, tripId]);
}

export type TripActions = ReturnType<typeof useTripActions>;
