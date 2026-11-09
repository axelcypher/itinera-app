import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type {
  CreateItemInput,
  CreateTrackInput,
  DayMetricsInput,
  ImportPayload,
  ImportSource,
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
import { keys, useOptimisticTrip, useTripMutation } from '../../lib/queries';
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

/** An item after a change, as the server stores it: the food's criteria change one at a time, the others stay. */
export const patchedItem = (item: Item, patch: UpdateItemInput): Item => ({
  ...item,
  ...patch,
  foodRating: { ...item.foodRating, ...patch.foodRating },
});

/** The trip edits used across the planner, each applied optimistically where that is safe. */
export function useTripActions(tripId: string) {
  const mutate = useTripMutation(tripId);
  const optimistic = useOptimisticTrip(tripId);
  const toast = useToast();
  const queryClient = useQueryClient();

  return useMemo(() => {
    /** Ways of days and stays live in their own query: changed there, it loads again. */
    const withActivity = async <T>(change: Promise<T>) => {
      const result = await change;
      if (result) void queryClient.invalidateQueries({ queryKey: keys.activity(tripId) });
      return result;
    };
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
      /**
       * Adds a stop at a lodging to a day: at its end, or right after a place. One change for the plan:
       * the stop shows where it belongs once both requests are through, without a jump from the end.
       */
      addLodgingStop: (sectionId: string, reservationId: string, afterItemId?: string) =>
        mutate(async () => {
          const created = await api.createItem(tripId, sectionId, { type: 'lodgingStop', reservationId });
          const stopId = created.id;
          const order = (created.trip.sections.find((s) => s.id === sectionId)?.items ?? [])
            .map((i) => i.id)
            .filter((id) => id !== stopId);
          const after = afterItemId ? order.indexOf(afterItemId) : -1;
          // Added at the end, which is right after the day's last item already.
          if (!stopId || after < 0 || after === order.length - 1) return created;
          order.splice(after + 1, 0, stopId);
          return { ...(await api.reorderItems(tripId, { sections: [{ sectionId, itemIds: order }] })), id: stopId };
        }),
      updateItem: (itemId: string, patch: UpdateItemInput) => {
        optimistic((t) => ({
          ...t,
          sections: t.sections.map((s) => ({ ...s, items: s.items.map((i) => (i.id === itemId ? patchedItem(i, patch) : i)) })),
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
      createTrack: (input: CreateTrackInput) => {
        const created = mutate(() => api.createTrack(tripId, input));
        return input.date ? withActivity(created) : created;
      },
      /** A way of a day or of a leg (only the former lives with the activity, but both are cheap to reload). */
      deleteTrack: (trackId: string) => withActivity(mutate(() => api.deleteTrack(tripId, trackId))),
      /** The lines a leg by public transport is planned on; null: the automatic connection. */
      setLegLines: (fromId: string, toId: string, lineIds: string[] | null) =>
        mutate(() => api.setLegLines(tripId, { fromId, toId, lineIds })),
      setDayMetrics: (date: string, input: DayMetricsInput) => mutate(() => api.setDayMetrics(tripId, date, input)),
      importActivity: (payload: ImportPayload) => withActivity(mutate(() => api.importActivity(tripId, payload))),
      clearImport: (source: ImportSource) => withActivity(mutate(() => api.clearImport(tripId, source))),
    };
  }, [mutate, optimistic, toast, tripId, queryClient]);
}

export type TripActions = ReturnType<typeof useTripActions>;
