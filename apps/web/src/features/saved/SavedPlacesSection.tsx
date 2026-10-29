import { useMemo, useState } from 'react';
import { Check, Loader2, Plus, StickyNote } from 'lucide-react';
import { Link } from 'react-router-dom';
import { sectionAccepts, type SavedPlace, type TripDetail } from '@itinera/shared';
import { Menu } from '../../components/ui/Menu';
import { PlacePhoto } from '../../components/ui/PlacePhoto';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/api';
import { formatDistance } from '../../lib/format';
import { placeIdsInTrip, sectionLabel } from '../../lib/sections';
import { CollapsibleBlock } from '../trip/CollapsibleBlock';
import type { TripActions } from '../trip/useTripActions';
import { NEARBY_KM, savedForTrip, useSavedPlaces } from './savedPlaces';

const actionSlotId = (savedId: string) => `saved-action-${savedId}`;

const withoutId = (set: Set<string>, id: string) => {
  const next = new Set(set);
  next.delete(id);
  return next;
};

/**
 * The Merkliste places near this trip, one click away from a list or day (with their notes); the
 * others on request. They stay on the Merkliste: it is a pool of options, not a to-do list.
 */
export function SavedPlacesSection({ trip, actions }: { trip: TripDetail; actions: TripActions }) {
  const saved = useSavedPlaces();
  const toast = useToast();
  const [showAll, setShowAll] = useState(false);
  // As in Explore: places on their way in, and places added here whose item the cached trip may not
  // show yet (an overlapping change delays it until its refetch). Both keep "+" from coming back.
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [addedHere, setAddedHere] = useState<Set<string>>(() => new Set());
  const targets = trip.sections.filter((s) => sectionAccepts(s.type, 'place'));
  const inTrip = placeIdsInTrip(trip);
  const { destination, sections } = trip;
  const entries = useMemo(
    () => (saved.data ? savedForTrip({ destination, sections }, saved.data, { all: showAll }) : []),
    [destination, sections, saved.data, showAll],
  );
  const nearCount = entries.filter((n) => n.near).length;

  const add = async (entry: SavedPlace, sectionId: string) => {
    const placeId = entry.place.placeId;
    if (!placeId || pending.has(placeId)) return;
    setPending((s) => new Set(s).add(placeId));
    // The Menu returns focus to "+", which is about to turn into a spinner: keep it on the card's action slot.
    requestAnimationFrame(() => document.getElementById(actionSlotId(entry.id))?.focus());
    const result = await actions.addItem(sectionId, { type: 'place', placeId, ...(entry.notes ? { notes: entry.notes } : {}) });
    const section = trip.sections.find((s) => s.id === sectionId);
    if (result && section) {
      toast.success(`${entry.place.name} → „${sectionLabel(trip, section)}“`);
      setAddedHere((s) => new Set(s).add(placeId));
    }
    setPending((s) => withoutId(s, placeId));
  };
  // Once the trip itself shows the place, it speaks for itself (and a later removal offers "+" again).
  if ([...addedHere].some((id) => inTrip.has(id))) setAddedHere((s) => new Set([...s].filter((id) => !inTrip.has(id))));

  const total = saved.data?.length ?? 0;
  const toggle = total > nearCount && (
    <button
      type="button"
      onClick={() => setShowAll((v) => !v)}
      aria-pressed={showAll}
      className="text-sm font-semibold text-brand-600 hover:underline"
    >
      {showAll ? 'Nur Orte in der Nähe' : `Alle ${total} gemerkten Orte zeigen`}
    </button>
  );

  let body;
  if (saved.isPending) {
    body = (
      <div className="flex h-24 items-center justify-center text-ink-muted">
        <Loader2 className="h-5 w-5 animate-spin" aria-label="Merkliste wird geladen" />
      </div>
    );
  } else if (saved.isError) {
    body = <p className="text-sm text-ink-muted">{errorMessage(saved.error)}</p>;
  } else if (entries.length === 0) {
    body = (
      <p className="text-sm text-ink-muted">
        {total === 0
          ? 'Noch nichts gemerkt. Orte für später sammelst du auf der '
          : total === 1
            ? `Dein gemerkter Ort liegt nicht in der Nähe dieser Reise (Umkreis ${NEARBY_KM} km). Er steht auf der `
            : `Keiner deiner ${total} gemerkten Orte liegt in der Nähe dieser Reise (Umkreis ${NEARBY_KM} km). Alle stehen auf der `}
        <Link to="/merkliste" className="font-semibold text-brand-600 hover:underline">
          Merkliste
        </Link>
        .
      </p>
    );
  } else {
    body = (
      <ul className="scrollbar-thin -mx-1 flex gap-3 overflow-x-auto px-1 pb-2" aria-label="Gemerkte Orte">
        {entries.map(({ entry, distance, near }) => {
          const placeId = entry.place.placeId;
          const added = !!placeId && (inTrip.has(placeId) || addedHere.has(placeId));
          return (
            <li key={entry.id} className="w-44 shrink-0">
              <div className="relative">
                <PlacePhoto
                  photoName={entry.place.photoName}
                  alt={entry.place.name}
                  width={360}
                  className="h-28 w-44 rounded-xl"
                />
                <div id={actionSlotId(entry.id)} tabIndex={-1} className="absolute bottom-2 right-2 rounded-full">
                  {added ? (
                    <span
                      role="img"
                      aria-label="Schon in der Reise"
                      title="Schon in der Reise"
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white shadow-card"
                    >
                      <Check className="h-4 w-4" />
                    </span>
                  ) : placeId && pending.has(placeId) ? (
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
                      items={targets.map((s) => ({ label: sectionLabel(trip, s), onSelect: () => void add(entry, s.id) }))}
                      trigger={({ toggle: open, triggerProps }) => (
                        <button
                          onClick={open}
                          {...triggerProps}
                          aria-label={`${entry.place.name} hinzufügen`}
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink shadow-card hover:bg-brand-500 hover:text-white"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      )}
                    />
                  )}
                </div>
              </div>
              <h3 className="mt-1.5 line-clamp-2 text-sm font-bold leading-snug">{entry.place.name}</h3>
              <p className="mt-0.5 text-xs text-ink-muted">
                {distance < 1000 ? 'in der Nähe' : `${formatDistance(distance)} entfernt`}
                {!near && ' · weiter weg'}
                {entry.place.category && ` · ${entry.place.category}`}
              </p>
              {entry.notes && (
                <p className="mt-1 flex gap-1 text-xs text-ink">
                  <StickyNote className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" aria-hidden />
                  <span className="line-clamp-2">{entry.notes}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <CollapsibleBlock id="block-saved" title="Aus deiner Merkliste" actions={toggle || undefined}>
      {body}
    </CollapsibleBlock>
  );
}
