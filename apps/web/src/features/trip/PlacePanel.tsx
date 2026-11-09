import { useEffect, useState } from 'react';
import { CalendarRange, ChevronLeft, ChevronRight, X } from 'lucide-react';
import clsx from 'clsx';
import { hasPlace, isRestaurant, stayLabel, type Item, type PlaceSnapshot, type Section, type TripDetail } from '@itinera/shared';
import { IconButton } from '../../components/ui/Button';
import { sectionLabel } from '../../lib/sections';
import { GoogleDetails, GoogleRating } from './GoogleDetails';
import { GooglePhotoViewer, PhotoButton } from './GooglePhotos';
import { HighlightStar, PlaceKindBadge } from './placeKinds';
import { RestaurantBadge } from './restaurants';
import { useTripUi } from './TripUi';

/** How wide the details are where there is room (on a phone they leave a strip for their tab). */
export const PANEL_WIDTH = 380;

function findPlace(trip: TripDetail, itemId: string): { item: Item & { place: PlaceSnapshot }; section: Section } | null {
  for (const section of trip.sections) {
    const item = section.items.find((i) => i.id === itemId);
    if (item && hasPlace(item)) return { item, section };
  }
  return null;
}

/**
 * Whether Escape belongs to something else: a field being edited, an open menu or a dialog. Not all of
 * them mark the key as handled (a dialog closes on it from its own listener), so they are asked for too.
 */
const escapeTaken = (event: KeyboardEvent) =>
  event.defaultPrevented ||
  document.querySelector('[role="dialog"]') !== null ||
  (event.target instanceof Element &&
    event.target.closest('input, textarea, select, [contenteditable="true"], [role="menu"]') !== null);

/**
 * The selected place's details, sliding in from the right over the map: its photo (a click shows the
 * photos large), name, kind, day and time, and Google's details. The tab on its left edge folds it
 * away, and so does Escape; folded, the tab stays at the right edge of the page for as long as the
 * place is selected. On a phone it lies over the list. Not over the statistics, whose map shows no places.
 */
export function PlacePanel({ trip }: { trip: TripDetail }) {
  const ui = useTripUi();
  const { detailsFolded: folded, setDetailsFolded } = ui;
  const [viewing, setViewing] = useState<number | null>(null);
  const found = ui.selectedItemId && ui.view !== 'stats' ? findPlace(trip, ui.selectedItemId) : null;
  const open = found !== null && !folded;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !escapeTaken(event)) setDetailsFolded(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, setDetailsFolded]);

  if (!found) return null;
  const { item, section } = found;
  const { place } = item;
  const kind = item.placeKind;
  const time = stayLabel(item);

  return (
    <>
      <aside
        aria-label={`Details zu ${place.name}`}
        style={{ width: `min(${PANEL_WIDTH}px, calc(100% - 2rem))` }}
        className={clsx(
          'fixed bottom-0 right-0 top-14 z-40 border-l border-gray-200 bg-white shadow-pop transition-transform duration-300',
          folded && 'translate-x-full',
        )}
      >
        <button
          type="button"
          onClick={() => setDetailsFolded(!folded)}
          aria-expanded={!folded}
          aria-controls="place-panel-body"
          aria-label={folded ? `Details zu ${place.name} ausklappen` : 'Details einklappen'}
          title={folded ? 'Details ausklappen' : 'Details einklappen'}
          className="absolute -left-8 top-1/2 flex h-14 w-8 -translate-y-1/2 items-center justify-center rounded-l-xl border border-r-0 border-gray-200 bg-white text-ink-muted shadow-card hover:text-ink"
        >
          {folded ? <ChevronLeft className="h-5 w-5" aria-hidden /> : <ChevronRight className="h-5 w-5" aria-hidden />}
        </button>
        {/* Folded it is out of sight, and out of reach of the keyboard and screen readers too. React 18 has no inert type. */}
        <div
          id="place-panel-body"
          className="scrollbar-thin h-full overflow-y-auto"
          aria-hidden={folded || undefined}
          {...(folded && { inert: '' })}
        >
          <div className="relative">
            <PhotoButton place={place} width={800} className="block h-48 w-full" onOpen={() => setViewing(0)} />
            <IconButton
              label="Auswahl aufheben"
              onClick={() => ui.selectItem(null)}
              className="absolute right-2 top-2 bg-white/90 shadow-card"
            >
              <X className="h-4 w-4" />
            </IconButton>
          </div>
          <div className="space-y-3 p-4">
            <div>
              <h2 className="break-words text-xl font-extrabold leading-snug">
                <HighlightStar kind={kind} />
                {place.name}
              </h2>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                <PlaceKindBadge kind={kind} />
                {isRestaurant(item) && <RestaurantBadge />}
                {place.category && <span>{place.category}</span>}
                <GoogleRating place={place} />
              </p>
              <p className="mt-1 text-sm text-ink-muted">
                {sectionLabel(trip, section)}
                {time && ` · ${time}`}
              </p>
              <button
                type="button"
                onClick={() => ui.selectItem(item.id, { scroll: true })}
                className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline"
              >
                <CalendarRange className="h-3.5 w-3.5" aria-hidden /> Im Reiseplan zeigen
              </button>
            </div>
            <GoogleDetails place={place} date={section.date} onOpenPhoto={setViewing} />
          </div>
        </div>
      </aside>
      {viewing !== null && <GooglePhotoViewer place={place} start={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
