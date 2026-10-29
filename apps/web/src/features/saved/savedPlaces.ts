import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { haversineMeters, type LatLng, type SavedPlace, type TripDetail } from '@itinera/shared';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/api';
import { keys } from '../../lib/queries';

/** A saved place counts as "near" a trip within this distance of its destination or one of its places. */
export const NEARBY_KM = 50;

export const useSavedPlaces = () => useQuery({ queryKey: keys.savedPlaces, queryFn: api.savedPlaces, staleTime: 60_000 });

/** Changes to the Merkliste, applied to the cached list at once; failures show a toast and reload it. */
export function useSavedPlaceActions() {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMemo(() => {
    const update = (change: (list: SavedPlace[]) => SavedPlace[]) => {
      // A refetch already on its way would put back what was just changed.
      void queryClient.cancelQueries({ queryKey: keys.savedPlaces });
      queryClient.setQueryData<SavedPlace[]>(keys.savedPlaces, (list) => (list ? change(list) : list));
    };
    const reload = () => void queryClient.invalidateQueries({ queryKey: keys.savedPlaces });

    const save = async (placeId: string, options: { notes?: string; sessionToken?: string } = {}) => {
      try {
        const saved = await api.savePlace({ placeId, ...options });
        update((list) => (list.some((s) => s.id === saved.id) ? list : [saved, ...list]));
        if (!queryClient.getQueryData(keys.savedPlaces)) reload();
        return saved;
      } catch (error) {
        toast.error(errorMessage(error));
        return undefined;
      }
    };

    const remove = async (saved: SavedPlace) => {
      update((list) => list.filter((s) => s.id !== saved.id));
      try {
        await api.deleteSavedPlace(saved.id);
        const placeId = saved.place.placeId;
        toast.info(
          `„${saved.place.name}“ von der Merkliste genommen`,
          placeId ? { label: 'Rückgängig', onClick: () => void save(placeId, { notes: saved.notes }) } : undefined,
          'saved-place-removed',
        );
      } catch (error) {
        toast.error(errorMessage(error));
        reload();
      }
    };

    const updateNotes = async (saved: SavedPlace, notes: string) => {
      update((list) => list.map((s) => (s.id === saved.id ? { ...s, notes } : s)));
      try {
        const fresh = await api.updateSavedPlace(saved.id, notes);
        update((list) => list.map((s) => (s.id === fresh.id ? fresh : s)));
      } catch (error) {
        toast.error(errorMessage(error));
        reload();
      }
    };

    return { save, remove, updateNotes };
  }, [queryClient, toast]);
}

/** The country of a Google address: its last part ("…, 1100-148 Lisboa, Portugal" → "Portugal"). */
export function countryOf(address: string | null): string | null {
  const last = address?.split(',').pop()?.trim();
  // A last part with digits is a postcode or street, not a country.
  return last && !/\d/.test(last) ? last : null;
}

/** The list by country (alphabetical, places without one last); within a country as saved (newest first). */
export function groupByCountry(saved: SavedPlace[]): { country: string | null; places: SavedPlace[] }[] {
  const groups = new Map<string | null, SavedPlace[]>();
  for (const entry of saved) {
    const country = countryOf(entry.place.address);
    groups.set(country, [...(groups.get(country) ?? []), entry]);
  }
  return [...groups]
    .map(([country, places]) => ({ country, places }))
    .sort((a, b) => (a.country === null ? 1 : b.country === null ? -1 : a.country.localeCompare(b.country, 'de')));
}

export interface NearbySaved {
  entry: SavedPlace;
  /** Metres to the closest of the destination and the planned places. */
  distance: number;
  /** Within NEARBY_KM, or in the country that is the trip's destination. */
  near: boolean;
}

/**
 * The saved places for a trip, nearest first: those near it (within NEARBY_KM of its destination or a
 * planned place, or anywhere in the destination when that is a country: a trip to "Japan" has the
 * country's centre as its destination, hundreds of kilometres from Kyoto), and with `all` the others after them.
 */
export function savedForTrip(
  trip: Pick<TripDetail, 'destination' | 'sections'>,
  saved: SavedPlace[],
  { all = false, radiusKm = NEARBY_KM }: { all?: boolean; radiusKm?: number } = {},
): NearbySaved[] {
  const planned = trip.sections.flatMap((s) => s.items.flatMap((i) => (i.place ? [i.place] : [])));
  const anchors: LatLng[] = [trip.destination, ...planned];
  const destination = trip.destination.name.toLocaleLowerCase('de');
  return saved
    .map((entry) => {
      const distance = Math.min(...anchors.map((a) => haversineMeters(a, entry.place)));
      const country = countryOf(entry.place.address)?.toLocaleLowerCase('de');
      return { entry, distance, near: distance <= radiusKm * 1000 || country === destination };
    })
    .filter((n) => all || n.near)
    .sort((a, b) => Number(b.near) - Number(a.near) || a.distance - b.distance);
}
