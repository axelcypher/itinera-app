import { useState, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import {
  ArrowRightLeft,
  BedDouble,
  Bookmark,
  BookmarkCheck,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  GripVertical,
  MapPin,
  MapPinOff,
  MoreHorizontal,
  StickyNote,
  Trash2,
  Wallet,
} from 'lucide-react';
import clsx from 'clsx';
import type { Item, Reservation, TripDetail } from '@itinera/shared';
import {
  firstLine,
  fitsSection,
  hasFoodRating,
  isRestaurant,
  isTransit,
  ownShare,
  shownPlace,
  stayEnd,
  stayLabel,
} from '@itinera/shared';
import { Button, IconButton } from '../../components/ui/Button';
import { InlineText } from '../../components/ui/InlineText';
import { Menu, type MenuItem } from '../../components/ui/Menu';
import { Popover } from '../../components/ui/Popover';
import { useToast } from '../../components/ui/Toast';
import { api } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { useConfig } from '../../lib/queries';
import { sectionLabel, todayIn } from '../../lib/sections';
import { useSavedPlaceActions, useSavedPlaces } from '../saved/savedPlaces';
import { MyRating } from './MyRating';
import { GoogleRating } from './GoogleDetails';
import { GooglePhotoViewer, PhotoButton } from './GooglePhotos';
import { stopAfterMenu } from './lodgingStops';
import { PlacePhotoStrip } from './PlacePhotos';
import { HighlightStar, Marker, PLACE_CARD, PlaceKindBadge, placeKindMenu, StopMarker } from './placeKinds';
import { FoodRatingMatrix, RateFoodOffer, RestaurantBadge, restaurantMenuItem } from './restaurants';
import { anchorId, useHoveredItem, useSetHoveredItem, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

/** Props that make an element the drag handle (from dnd-kit's useSortable). */
export type HandleProps = HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement> };

interface CardProps {
  trip: TripDetail;
  item: Item;
  actions: TripActions;
  handle: HandleProps;
  color: string;
  /** Number on the marker (places in a day); null shows a plain pin. */
  number: number | null;
  /** The day the place is planned for, so opening hours show that weekday. */
  date?: string | null;
  onAddExpense?: (item: Item) => void;
}

/**
 * Hover-only controls stay reachable: they also show while the card holds keyboard focus, and always
 * on touch screens, which have no hover.
 */
const REVEAL =
  'opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100';

/**
 * Where focus goes when a card is removed: the next card's handle, else the previous one, else the
 * section's input. Captured before the removal, applied right after it.
 */
function focusAfterRemoval(itemId: string): () => void {
  const card = document.getElementById(anchorId('item', itemId));
  const section = card?.closest('section');
  const handles = [...(section?.querySelectorAll<HTMLElement>('[data-item-handle]') ?? [])];
  const own = card?.querySelector<HTMLElement>('[data-item-handle]');
  const index = own ? handles.indexOf(own) : -1;
  const target = handles[index + 1] ?? handles[index - 1] ?? section?.querySelector<HTMLElement>('input, textarea');
  return () => requestAnimationFrame(() => target?.focus());
}

function removeItem(actions: TripActions, item: Item, label: string) {
  const refocus = focusAfterRemoval(item.id);
  void actions.deleteItem(item.id, label);
  refocus();
}

/** Ring around a card whose marker is hovered on the map. Its own component, so hovering re-renders only it. */
function MapHoverRing({ itemId }: { itemId: string }) {
  const hovered = useHoveredItem() === itemId;
  return hovered ? <span aria-hidden className="pointer-events-none absolute inset-0 rounded-xl ring-2 ring-brand-300" /> : null;
}

function DragHandle({
  handle,
  children,
  label,
  onClick,
}: {
  handle: HandleProps;
  children: ReactNode;
  label: string;
  onClick?: () => void;
}) {
  const { ref, ...rest } = handle;
  return (
    <button
      ref={ref as Ref<HTMLButtonElement>}
      {...(rest as HTMLAttributes<HTMLButtonElement>)}
      data-item-handle
      onClick={onClick}
      aria-label={label}
      className="group/handle relative flex cursor-grab touch-none items-start active:cursor-grabbing"
    >
      {/* Left of the marker, in the plan's margin; on phones that margin is too narrow and the marker itself is the grip. */}
      <GripVertical
        className={clsx('absolute -left-5 top-1.5 hidden h-4 w-4 text-ink-soft transition-opacity sm:block', REVEAL)}
        aria-hidden
      />
      {children}
    </button>
  );
}

function moveItems(trip: TripDetail, item: Item, actions: TripActions): MenuItem[] {
  return trip.sections
    .filter((s) => s.id !== item.sectionId && fitsSection(s.type, item))
    .map((s) => ({
      label: sectionLabel(trip, s),
      icon: <ArrowRightLeft className="h-4 w-4" />,
      onSelect: () => void actions.moveItem(trip, item.id, s.id),
    }));
}

/** The time of a place: from–to, or for a transit station (no stay) one time only. */
function TimeChip({ item, actions }: { item: Item; actions: TripActions }) {
  const transit = isTransit(item);
  const [start, setStart] = useState(item.startTime ?? '');
  const [end, setEnd] = useState(stayEnd(item) ?? '');
  const label = stayLabel(item);
  return (
    <Popover
      label={`Uhrzeit für ${item.place?.name ?? 'Eintrag'}`}
      trigger={({ toggle, triggerProps }) => (
        <button
          onClick={() => {
            setStart(item.startTime ?? '');
            setEnd(stayEnd(item) ?? '');
            toggle();
          }}
          {...triggerProps}
          className={clsx(
            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold',
            label ? 'bg-white text-ink shadow-card' : clsx('text-ink-muted hover:text-ink', REVEAL),
          )}
        >
          <Clock className="h-3 w-3" />
          {label ?? 'Zeit'}
        </button>
      )}
    >
      {(close) => (
        <form
          className="w-56 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            // A transit station's kept end time (from before it became one) stays as it is, unseen.
            void actions.updateItem(
              item.id,
              transit ? { startTime: start || null } : { startTime: start || null, endTime: end || null },
            );
            close();
          }}
        >
          {transit ? (
            <label className="block text-xs font-semibold text-ink-muted">
              Um (Umstieg, ohne Aufenthalt)
              <input type="time" className="input mt-1 px-2" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-semibold text-ink-muted">
                Von
                <input type="time" className="input mt-1 px-2" value={start} onChange={(e) => setStart(e.target.value)} />
              </label>
              <label className="text-xs font-semibold text-ink-muted">
                Bis
                <input type="time" className="input mt-1 px-2" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
              </label>
            </div>
          )}
          <div className="flex justify-between">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                // A transit station loses only its time; the end it kept stays, unseen.
                void actions.updateItem(item.id, transit ? { startTime: null } : { startTime: null, endTime: null });
                close();
              }}
            >
              Entfernen
            </Button>
            <Button type="submit" size="sm">
              Speichern
            </Button>
          </div>
        </form>
      )}
    </Popover>
  );
}

export function PlaceCard({ trip, item, actions, handle, color, number, date, onAddExpense }: CardProps) {
  const ui = useTripUi();
  const setHovered = useSetHoveredItem();
  const library = useConfig().data?.photos;
  const [expanded, setExpanded] = useState(false);
  const [viewingPhotos, setViewingPhotos] = useState(false);
  const place = item.place!;
  const photos = library ? trip.photos.filter((p) => p.itemId === item.id) : [];
  const toast = useToast();
  const savedPlaces = useSavedPlaces();
  const savedActions = useSavedPlaceActions();
  const placeId = place.placeId;
  const savedEntry = placeId ? savedPlaces.data?.find((s) => s.place.placeId === placeId) : undefined;
  const bookmark: MenuItem[] = !placeId
    ? []
    : savedEntry
      ? [
          {
            label: 'Von der Merkliste nehmen',
            icon: <BookmarkCheck className="h-4 w-4" />,
            onSelect: () => void savedActions.remove(savedEntry),
          },
        ]
      : [
          {
            label: 'Auf die Merkliste',
            icon: <Bookmark className="h-4 w-4" />,
            onSelect: async () => {
              // The place's notes come along: they are usually the reason to remember it.
              const saved = await savedActions.save(placeId, item.notes.trim() ? { notes: item.notes } : {});
              // Also right when it was saved before (and the list had not loaded): it is on the list either way.
              if (saved) toast.success(`„${place.name}“ ist auf der Merkliste – für spätere Reisen`);
            },
          },
        ];
  const selected = ui.selectedItemId === item.id;
  // What counts towards the budget: the own part of shared expenses, summed in cents.
  const linked = trip.expenses.filter((e) => e.itemId === item.id);
  const cost = linked.reduce((sum, e) => sum + Math.round(ownShare(e.amount, e.split) * 100), 0) / 100;
  const costShared = linked.some((e) => e.split !== null);
  const allHidden = photos.length > 0 && photos.every((p) => p.hidden);
  const kind = item.placeKind;
  const transit = isTransit(kind);
  // A transit station steps back: its notes, own photos and details wait until the card is opened.
  const folded = transit && !expanded;
  const restaurant = isRestaurant(item);
  const foodRated = restaurant && hasFoodRating(item.foodRating);
  // Stars once the day has come (or when rated already): before, there is nothing to rate. A transit
  // station is only passed through: nothing to rate there.
  const dayReached = date != null && date <= todayIn(trip.timeZone);
  const showRating = !transit && (dayReached || item.rating !== null || foodRated);
  const setRestaurant = (value: boolean) => void actions.updateItem(item.id, { restaurant: value });
  const menu: (MenuItem | 'divider')[] = [
    ...placeKindMenu(kind, (placeKind) => void actions.updateItem(item.id, { placeKind })),
    // A transit station is no restaurant (a mark it had stays stored, unseen).
    ...(transit ? [] : [restaurantMenuItem(item.restaurant, setRestaurant)]),
    'divider',
    ...bookmark,
    item.hiddenOnMap
      ? {
          label: 'Auf der Karte zeigen',
          icon: <MapPin className="h-4 w-4" />,
          onSelect: () => void actions.updateItem(item.id, { hiddenOnMap: false }),
        }
      : {
          label: 'Auf der Karte ausblenden',
          icon: <MapPinOff className="h-4 w-4" />,
          onSelect: () => void actions.updateItem(item.id, { hiddenOnMap: true }),
        },
    ...(onAddExpense
      ? [{ label: 'Ausgabe hinzufügen', icon: <Wallet className="h-4 w-4" />, onSelect: () => onAddExpense(item) }]
      : []),
    // For the presentation and the shared link; the photos stay on the card.
    ...(photos.length > 0
      ? [
          {
            label: allHidden ? 'Alle Fotos einblenden' : 'Alle Fotos ausblenden',
            icon: allHidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />,
            onSelect: () =>
              void actions.mutate(() => api.hidePhotos(trip.id, { photoIds: photos.map((p) => p.id), hidden: !allHidden })),
          },
        ]
      : []),
    ...(place.googleMapsUri
      ? [
          {
            label: 'In Google Maps öffnen',
            icon: <ExternalLink className="h-4 w-4" />,
            onSelect: () => window.open(place.googleMapsUri!, '_blank', 'noopener'),
          },
        ]
      : []),
    'divider',
    ...stopAfterMenu(trip, item, actions),
    ...moveItems(trip, item, actions),
    'divider',
    {
      label: 'Entfernen',
      icon: <Trash2 className="h-4 w-4" />,
      danger: true,
      onSelect: () => removeItem(actions, item, place.name),
    },
  ];

  return (
    <div
      id={anchorId('item', item.id)}
      className="group/card flex gap-3"
      onMouseEnter={() => setHovered(item.id)}
      onMouseLeave={() => setHovered(null)}
    >
      {/* A click (not a drag: the sensor needs 6 px of movement) selects the place on the map. */}
      <DragHandle handle={handle} label={`${place.name} verschieben`} onClick={() => ui.selectItem(item.id)}>
        <Marker color={color} number={number} kind={kind} className={transit ? 'mt-2.5' : 'mt-3'} />
      </DragHandle>
      <div
        data-place-kind={kind}
        className={clsx(
          'relative min-w-0 flex-1 rounded-xl transition-shadow',
          PLACE_CARD[kind].box,
          selected ? 'ring-2 ring-brand-300' : PLACE_CARD[kind].hover,
        )}
      >
        <div className="flex gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2">
              {/* Opens the place's details beside the plan; a transit station also unfolds what it keeps folded. */}
              <button
                onClick={() => {
                  if (transit) setExpanded((v) => !v);
                  ui.showDetails(item.id);
                }}
                className="min-w-0 flex-1 text-left"
                aria-expanded={transit ? expanded : undefined}
                title="Details zeigen"
              >
                {/* Two lines before it is cut: on a phone the time and the photo leave a name little room. */}
                <h4 className={clsx('line-clamp-2 break-words leading-snug', PLACE_CARD[kind].title)}>
                  <HighlightStar kind={kind} />
                  {place.name}
                </h4>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                  <PlaceKindBadge kind={kind} />
                  {restaurant && <RestaurantBadge />}
                  {item.hiddenOnMap && (
                    <span className="inline-flex items-center gap-0.5 font-semibold" title="Auf der Karte ausgeblendet">
                      <MapPinOff className="h-3 w-3" aria-hidden /> nicht auf der Karte
                    </span>
                  )}
                  {place.category && <span>{place.category}</span>}
                  {!transit && <GoogleRating place={place} />}
                </div>
              </button>
              <div className="flex shrink-0 items-center gap-1">
                {cost > 0 && (
                  <span
                    className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-ink shadow-card"
                    title={costShared ? 'Verknüpfte Ausgaben (dein Anteil)' : 'Verknüpfte Ausgaben'}
                  >
                    {formatMoney(cost, trip.currency)}
                  </span>
                )}
                <TimeChip item={item} actions={actions} />
                <Menu
                  items={menu}
                  trigger={({ toggle, triggerProps }) => (
                    <IconButton
                      label={`Optionen für ${place.name}`}
                      onClick={toggle}
                      {...triggerProps}
                      className={clsx('h-7 w-7', REVEAL)}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </IconButton>
                  )}
                />
              </div>
            </div>
            {!folded && (
              <InlineText
                multiline
                value={item.notes}
                placeholder="Notizen, Links, Tipps …"
                ariaLabel={`Notizen zu ${place.name}`}
                maxLength={10_000}
                onSave={(notes) => void actions.updateItem(item.id, { notes })}
                className="mt-1.5 text-sm text-ink"
              />
            )}
            {folded && item.notes.trim() && (
              <p className="mt-0.5 truncate text-xs text-ink-muted" title={item.notes}>
                {firstLine(item.notes)}
              </p>
            )}
            {showRating && (
              <div className="flex flex-wrap items-center gap-x-3">
                <MyRating
                  item={item}
                  placeName={place.name}
                  onChange={(stars) => void actions.updateItem(item.id, { rating: stars })}
                />
                <RateFoodOffer item={item} onAccept={() => setRestaurant(true)} />
              </div>
            )}
            {restaurant && showRating && (
              <FoodRatingMatrix
                rating={item.foodRating}
                placeName={place.name}
                onChange={(foodRating) => void actions.updateItem(item.id, { foodRating })}
              />
            )}
            {library && !folded && (
              <PlacePhotoStrip trip={trip} photos={photos} placeName={place.name} webUrl={library.webUrl} actions={actions} />
            )}
          </div>
          {!transit && (
            <PhotoButton
              place={place}
              width={200}
              className="h-16 w-16 shrink-0 self-start rounded-lg sm:h-20 sm:w-20"
              onOpen={() => setViewingPhotos(true)}
            />
          )}
        </div>
        {viewingPhotos && <GooglePhotoViewer place={place} onClose={() => setViewingPhotos(false)} />}
        <MapHoverRing itemId={item.id} />
      </div>
    </div>
  );
}

/**
 * A stop at the lodging between the day's places, under the lodging's name: its time and notes, and
 * what opens the booking. No number, kind, rating or photos: it is no station of the day.
 */
export function LodgingStopCard({
  trip,
  item,
  actions,
  handle,
  color,
  onOpenReservation,
}: Omit<CardProps, 'number' | 'date' | 'onAddExpense'> & { onOpenReservation: (reservation: Reservation) => void }) {
  const place = shownPlace({ ...item, place: item.place! }, trip.reservations);
  const lodging = trip.reservations.find((r) => r.id === item.lodgingId);
  const openLodging = lodging && (() => onOpenReservation(lodging));
  const menu: (MenuItem | 'divider')[] = [
    ...(openLodging ? [{ label: 'Unterkunft öffnen', icon: <BedDouble className="h-4 w-4" />, onSelect: openLodging }] : []),
    item.hiddenOnMap
      ? {
          label: 'Auf der Karte zeigen',
          icon: <MapPin className="h-4 w-4" />,
          onSelect: () => void actions.updateItem(item.id, { hiddenOnMap: false }),
        }
      : {
          label: 'Auf der Karte ausblenden',
          icon: <MapPinOff className="h-4 w-4" />,
          onSelect: () => void actions.updateItem(item.id, { hiddenOnMap: true }),
        },
    'divider',
    ...moveItems(trip, item, actions),
    'divider',
    {
      label: 'Entfernen',
      icon: <Trash2 className="h-4 w-4" />,
      danger: true,
      onSelect: () => removeItem(actions, item, place.name),
    },
  ];
  return (
    <div id={anchorId('item', item.id)} className="group/card flex gap-3">
      <DragHandle handle={handle} label={`${place.name} verschieben`}>
        <StopMarker color={color} className="mt-2" />
      </DragHandle>
      <div className="flex min-w-0 flex-1 items-start gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2">
        <div className="min-w-0 flex-1">
          <button onClick={openLodging} disabled={!openLodging} className="block max-w-full text-left" title="Unterkunft öffnen">
            <h4 className="break-words font-semibold leading-snug">{place.name}</h4>
            <span className="text-xs text-ink-muted">
              Zwischenstopp in der Unterkunft
              {item.hiddenOnMap && ' · nicht auf der Karte'}
            </span>
          </button>
          <InlineText
            multiline
            value={item.notes}
            placeholder="Notizen …"
            ariaLabel={`Notizen zum Zwischenstopp in ${place.name}`}
            maxLength={10_000}
            onSave={(notes) => void actions.updateItem(item.id, { notes })}
            className="mt-1 text-sm text-ink"
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <TimeChip item={item} actions={actions} />
          <Menu
            items={menu}
            trigger={({ toggle, triggerProps }) => (
              <IconButton
                label={`Optionen für den Zwischenstopp in ${place.name}`}
                onClick={toggle}
                {...triggerProps}
                className={clsx('h-7 w-7', REVEAL)}
              >
                <MoreHorizontal className="h-4 w-4" />
              </IconButton>
            )}
          />
        </div>
      </div>
    </div>
  );
}

export function NoteCard({ trip, item, actions, handle }: Omit<CardProps, 'color' | 'number'>) {
  return (
    <div id={anchorId('item', item.id)} className="group/card flex gap-3">
      <DragHandle handle={handle} label="Notiz verschieben">
        <span className="mt-2 flex h-7 w-7 items-center justify-center rounded-full bg-amber-100 text-amber-700">
          <StickyNote className="h-3.5 w-3.5" />
        </span>
      </DragHandle>
      <div className="flex min-w-0 flex-1 items-start gap-1 rounded-xl border border-amber-100 bg-amber-50/60 px-3 py-2">
        <InlineText
          multiline
          required
          value={item.text}
          ariaLabel="Notiz"
          maxLength={10_000}
          onSave={(text) => void actions.updateItem(item.id, { text })}
          className="flex-1 text-sm"
        />
        <Menu
          items={[
            ...moveItems(trip, item, actions),
            'divider',
            {
              label: 'Löschen',
              icon: <Trash2 className="h-4 w-4" />,
              danger: true,
              onSelect: () => removeItem(actions, item, 'Notiz'),
            },
          ]}
          trigger={({ toggle, triggerProps }) => (
            <IconButton label="Optionen für Notiz" onClick={toggle} {...triggerProps} className={clsx('h-7 w-7', REVEAL)}>
              <MoreHorizontal className="h-4 w-4" />
            </IconButton>
          )}
        />
      </div>
    </div>
  );
}

export function TodoRow({ item, actions, handle }: Omit<CardProps, 'color' | 'number' | 'trip'>) {
  return (
    <div id={anchorId('item', item.id)} className="group/card flex items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-gray-50">
      <DragHandle handle={handle} label="Aufgabe verschieben">
        <GripVertical className="h-4 w-4 text-ink-soft" />
      </DragHandle>
      <input
        type="checkbox"
        checked={item.checked}
        onChange={(e) => void actions.updateItem(item.id, { checked: e.target.checked })}
        aria-label={item.text}
        className="h-4 w-4 rounded border-gray-300 accent-brand-500"
      />
      <InlineText
        required
        value={item.text}
        ariaLabel="Aufgabe"
        maxLength={500}
        onSave={(text) => void actions.updateItem(item.id, { text })}
        className={clsx('flex-1 text-sm', item.checked && 'text-ink-soft line-through')}
      />
      <IconButton
        label="Aufgabe löschen"
        onClick={() => removeItem(actions, item, item.text)}
        className={clsx('h-7 w-7', REVEAL)}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </IconButton>
    </div>
  );
}
