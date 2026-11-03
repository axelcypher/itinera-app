import { tripStages, type Section, type TripStage } from '@itinera/shared';
import type { MapFilter } from './TripUi';

/** What the map's filter shows: the sections whose places, legs and heat are drawn. */
export interface MapScope {
  kind: MapFilter['kind'];
  /** Changes with the filter (not with edits inside it): the map fits to the places again when it does. */
  key: string;
  sectionIds: ReadonlySet<string>;
  /** The days' dates, for the heat. */
  dates: string[];
  /** The stage shown, for a stage filter. */
  stage: TripStage | null;
}

/** The map's filter applied to the trip; null shows everything (also when the filtered day or stage is gone). */
export function mapScope(trip: { sections: Section[] }, filter: MapFilter | null): MapScope | null {
  if (!filter) return null;
  const key = `${filter.kind}:${filter.id}`;
  if (filter.kind === 'day') {
    const date = trip.sections.find((s) => s.id === filter.id)?.date;
    return date ? { kind: 'day', key, sectionIds: new Set([filter.id]), dates: [date], stage: null } : null;
  }
  const stage = tripStages(trip.sections).find((s) => s.id === filter.id);
  if (!stage) return null;
  return {
    kind: 'stage',
    key,
    sectionIds: new Set(stage.days.map((d) => d.id)),
    dates: stage.days.map((d) => d.date!),
    stage,
  };
}

/** Whether the map shows the section's places. */
export const inScope = (scope: MapScope | null, sectionId: string) => !scope || scope.sectionIds.has(sectionId);

/**
 * The day whose route stands out among those shown: today's, else (or while today's is not shown) the
 * picked place's. None with a single day shown, where there is nothing to stand out from.
 */
export function focusDayOf(shownIds: readonly string[], todayId?: string, pickedId?: string): string | null {
  if (shownIds.length < 2) return null;
  return [todayId, pickedId].find((id) => id !== undefined && shownIds.includes(id)) ?? null;
}
