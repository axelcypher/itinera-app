import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck, Check, Loader2, Plus, Star } from 'lucide-react';
import clsx from 'clsx';
import {
  RECOMMENDATION_CATEGORIES,
  sectionAccepts,
  type PlaceSnapshot,
  type RecommendationCategory,
  type TripDetail,
} from '@itinera/shared';
import { Menu } from '../../components/ui/Menu';
import { PlacePhoto } from '../../components/ui/PlacePhoto';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/api';
import { formatRating } from '../../lib/format';
import { keys } from '../../lib/queries';
import { placeIdsInTrip, sectionLabel } from '../../lib/sections';
import { useSavedPlaceActions, useSavedPlaces } from '../saved/savedPlaces';
import { CollapsibleBlock } from './CollapsibleBlock';
import type { TripActions } from './useTripActions';

const actionSlotId = (placeId: string) => `explore-action-${placeId}`;

const withoutId = (set: Set<string>, id: string) => {
  const next = new Set(set);
  next.delete(id);
  return next;
};

const LABELS: Record<RecommendationCategory, string> = {
  attractions: 'Sehenswürdigkeiten',
  restaurants: 'Restaurants',
  cafes: 'Cafés',
  bars: 'Bars',
  museums: 'Museen',
  nature: 'Natur & Parks',
};

/** Wanderlog's "Explore": Google's top places at the destination, one click away from a list or day. */
export function ExploreSection({ trip, actions }: { trip: TripDetail; actions: TripActions }) {
  const toast = useToast();
  const [category, setCategory] = useState<RecommendationCategory>('attractions');
  // Places on their way into the trip, and places added here whose item the cached trip may not show
  // yet (an overlapping change delays it until its refetch): both keep "+" from being offered again.
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [addedHere, setAddedHere] = useState<Set<string>>(() => new Set());
  const places = useQuery({
    queryKey: keys.recommendations(trip.id, category),
    queryFn: () => api.recommendations(trip.id, category),
    staleTime: 60 * 60 * 1000,
  });
  const targets = trip.sections.filter((s) => sectionAccepts(s.type, 'place'));
  // A find that does not fit this trip can go on the Merkliste for another one.
  const savedPlaces = useSavedPlaces();
  const savedActions = useSavedPlaceActions();
  const savedIds = new Set(savedPlaces.data?.map((s) => s.place.placeId));
  const toggleSaved = async (place: PlaceSnapshot) => {
    if (!place.placeId) return;
    const entry = savedPlaces.data?.find((s) => s.place.placeId === place.placeId);
    if (entry) return savedActions.remove(entry);
    if (await savedActions.save(place.placeId)) toast.success(`„${place.name}“ ist auf der Merkliste`);
  };

  const add = async (place: PlaceSnapshot, sectionId: string) => {
    const placeId = place.placeId;
    if (!placeId || pending.has(placeId)) return;
    setPending((s) => new Set(s).add(placeId));
    // The Menu returns focus to "+", which is about to turn into a spinner: keep focus on the card's action slot.
    requestAnimationFrame(() => document.getElementById(actionSlotId(placeId))?.focus());
    const result = await actions.addItem(sectionId, { type: 'place', placeId });
    const section = trip.sections.find((s) => s.id === sectionId);
    if (result && section) {
      toast.success(`${place.name} → „${sectionLabel(trip, section)}"`);
      setAddedHere((s) => new Set(s).add(placeId));
    }
    setPending((s) => withoutId(s, placeId));
  };
  const added = placeIdsInTrip(trip);
  // Once the trip itself shows the place, it speaks for itself (and a later removal offers "+" again).
  if ([...addedHere].some((id) => added.has(id))) setAddedHere((s) => new Set([...s].filter((id) => !added.has(id))));

  return (
    <CollapsibleBlock id="block-explore" title="Entdecken">
      <div className="scrollbar-thin -mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1">
        {RECOMMENDATION_CATEGORIES.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            aria-pressed={c === category}
            className={clsx(
              'shrink-0 rounded-full border px-3 py-1 text-sm font-semibold transition-colors',
              c === category
                ? 'border-ink bg-ink text-white'
                : 'border-gray-200 text-ink-muted hover:border-gray-300 hover:text-ink',
            )}
          >
            {LABELS[c]}
          </button>
        ))}
      </div>
      {places.isPending ? (
        <div className="flex h-40 items-center justify-center text-ink-muted">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : places.isError ? (
        <p className="text-sm text-ink-muted">{errorMessage(places.error)}</p>
      ) : places.data.length === 0 ? (
        <p className="text-sm text-ink-muted">Keine Vorschläge gefunden.</p>
      ) : (
        <div className="scrollbar-thin -mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
          {places.data.map((place) => {
            const isAdded = !!place.placeId && (added.has(place.placeId) || addedHere.has(place.placeId));
            const isPending = !!place.placeId && pending.has(place.placeId);
            const isSaved = !!place.placeId && savedIds.has(place.placeId);
            return (
              <article key={place.placeId ?? place.name} className="w-44 shrink-0">
                <div className="relative">
                  <PlacePhoto photoName={place.photoName} alt={place.name} width={360} className="h-28 w-44 rounded-xl" />
                  {place.placeId && (
                    <button
                      type="button"
                      onClick={() => void toggleSaved(place)}
                      aria-pressed={isSaved}
                      aria-label={`${place.name} auf die Merkliste`}
                      title={isSaved ? 'Auf der Merkliste – zum Entfernen klicken' : 'Auf die Merkliste'}
                      className="absolute left-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-ink shadow-card hover:bg-white"
                    >
                      {isSaved ? (
                        <BookmarkCheck className="h-4 w-4 text-brand-600" aria-hidden />
                      ) : (
                        <Bookmark className="h-4 w-4" aria-hidden />
                      )}
                    </button>
                  )}
                  <div
                    id={place.placeId ? actionSlotId(place.placeId) : undefined}
                    tabIndex={-1}
                    className="absolute bottom-2 right-2 rounded-full"
                  >
                    {isAdded ? (
                      <span
                        role="img"
                        aria-label="Schon in der Reise"
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white shadow-card"
                        title="Schon in der Reise"
                      >
                        <Check className="h-4 w-4" />
                      </span>
                    ) : isPending ? (
                      <span
                        role="status"
                        aria-label="Wird hinzugefügt"
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-card"
                      >
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </span>
                    ) : (
                      <Menu
                        header="Hinzufügen zu"
                        items={targets.map((s) => ({ label: sectionLabel(trip, s), onSelect: () => void add(place, s.id) }))}
                        trigger={({ toggle, triggerProps }) => (
                          <button
                            onClick={toggle}
                            {...triggerProps}
                            aria-label={`${place.name} hinzufügen`}
                            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink shadow-card hover:bg-brand-500 hover:text-white"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        )}
                      />
                    )}
                  </div>
                </div>
                <h4 className="mt-1.5 line-clamp-2 text-sm font-bold leading-snug">{place.name}</h4>
                <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-muted">
                  {place.rating !== null && (
                    <>
                      <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                      {formatRating(place.rating)}
                    </>
                  )}
                  {place.category && <span className="truncate">· {place.category}</span>}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </CollapsibleBlock>
  );
}
