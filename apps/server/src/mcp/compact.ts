// Model-friendly views of the API's answers for the MCP tools: only what planning needs, empty fields
// left out, and counts instead of bulk data (a trip easily has thousands of assigned photos).

import {
  effectiveLegMinutes,
  effectiveLegMode,
  effectiveRating,
  effectiveLodgingLegMinutes,
  effectiveLodgingLegMode,
  hasFoodRating,
  hasPlace,
  haversineMeters,
  isRestaurant,
  lodgingLegs,
  ownShare,
  ratingFromFood,
  RESERVATION_EXPENSE_CATEGORIES,
  sectionLodgings,
  shownPlace,
  stayEnd,
  tripStages,
  type CostSplit,
  type Expense,
  type Item,
  type LatLng,
  type LodgingLegChoice,
  type LodgingLegEnds,
  type PlaceDetails,
  type PlaceSnapshot,
  type Reservation,
  type SavedPlace,
  type Section,
  type TravelMode,
  type Trip,
  type TripDetail,
  type TripSummary,
} from '@itinera/shared';

/** Drops null, undefined, '' and false, so absent means "not set". */
function prune<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false),
  ) as Partial<T>;
}

const km = (meters: number) => Math.round(meters / 100) / 10;
const cents = (amount: number) => Math.round(amount * 100);

export function compactPlace(place: PlaceSnapshot) {
  return prune({
    name: place.name,
    address: place.address,
    lat: place.lat,
    lng: place.lng,
    placeId: place.placeId,
    category: place.category,
    rating: place.rating,
    ratingCount: place.ratingCount,
  });
}

export function compactPlaceDetails(place: PlaceDetails, from?: LatLng) {
  return prune({
    ...compactPlace(place),
    types: place.types.length ? place.types.slice(0, 8) : null,
    summary: place.summary,
    priceLevel: place.priceLevel,
    openingHours: place.openingHours.length ? place.openingHours : null,
    website: place.website,
    phone: place.phone,
    googleMapsUri: place.googleMapsUri,
    photoCount: place.photos.length || null,
    distanceKm: from ? km(haversineMeters(from, place)) : null,
  });
}

export function compactTripSummary(trip: TripSummary) {
  return prune({
    id: trip.id,
    title: trip.title,
    destination: trip.destination.name,
    startDate: trip.startDate,
    endDate: trip.endDate,
    timeZone: trip.timeZone,
    placeCount: trip.placeCount,
    updatedAt: trip.updatedAt,
  });
}

export function compactTripMeta(trip: Trip) {
  return {
    id: trip.id,
    title: trip.title,
    destination: prune({ ...trip.destination }),
    startDate: trip.startDate,
    endDate: trip.endDate,
    timeZone: trip.timeZone,
    budget: trip.budget,
    currency: trip.currency,
    ...prune({ notes: trip.notes }),
  };
}

/** The place items of a section in order: legs run between consecutive places, notes in between do not count. */
function nextPlaceIds(section: Section): Map<string, string | null> {
  const places = section.items.filter((i) => i.place);
  return new Map(places.map((item, index) => [item.id, places[index + 1]?.id ?? null]));
}

/**
 * `sectionMode`: the travel mode of the item's section, which a leg without its own mode has;
 * `reservations`: the trip's, so a stop at the lodging goes by the lodging's name (see shownPlace).
 */
export function compactItem(
  item: Item,
  nextPlaceId: string | null | undefined,
  sectionMode: TravelMode,
  photoCount = 0,
  reservations: Reservation[] = [],
) {
  const legMode = item.place && nextPlaceId ? effectiveLegMode(item, nextPlaceId) : null;
  return prune({
    id: item.id,
    kind: item.type,
    ...(hasPlace(item) ? compactPlace(shownPlace(item, reservations)) : { text: item.text }),
    startTime: item.startTime,
    // A transit station has no stay, so neither an end nor stars of its own (both kept, unseen).
    endTime: stayEnd(item),
    notes: item.notes,
    checked: item.type === 'todo' ? item.checked : null,
    // Only a choice that applies to the leg as it is now; otherwise the section's travelMode is used.
    legModeToNext: legMode,
    // The same for a travel time entered by hand: only while it fits the leg's next place and mode.
    legMinutes: item.place && nextPlaceId ? effectiveLegMinutes(item, nextPlaceId, legMode ?? sectionMode) : null,
    hiddenOnMap: item.hiddenOnMap,
    // A stop at this lodging (its reservation id), not a station of its own (see add_lodging_stop).
    stopAtLodging: item.lodgingId,
    placeKind: item.place && item.placeKind !== 'normal' ? item.placeKind : null,
    restaurant: isRestaurant(item),
    // Only the criteria rated, and only while it is a restaurant (otherwise they are kept, unseen).
    foodRating: isRestaurant(item) && hasFoodRating(item.foodRating) ? prune(item.foodRating) : null,
    // The user's own stars (the place's `rating` is Google's); a restaurant without them has its food's mean.
    myRating: effectiveRating(item),
    myRatingFromFood: ratingFromFood(item),
    photoCount: photoCount || null,
  });
}

function photoCounts(trip: TripDetail): Map<string, number> {
  const counts = new Map<string, number>();
  for (const photo of trip.photos) counts.set(photo.itemId, (counts.get(photo.itemId) ?? 0) + 1);
  return counts;
}

/** A lodging as days name it; `withoutPlace`: it has no place, so no leg leads there. */
export const lodgingRef = (lodging: Reservation) =>
  prune({ reservationId: lodging.id, name: lodging.title || lodging.place?.name || 'Unterkunft', withoutPlace: !lodging.place });

/** The day's lodgings and the legs there as they are now (see lodgingLegs). */
export function dayLodgingLegs(section: Section, reservations: Reservation[]) {
  const lodgings = sectionLodgings(reservations, section);
  return { lodgings, legs: lodgingLegs(section.items.filter(hasPlace), lodgings) };
}

/**
 * Where a day starts and ends, and the mode and time chosen for the legs there, only while they apply
 * to the legs as they are now (like legModeToNext and legMinutes).
 */
function lodgingFields(section: Section, reservations: Reservation[]) {
  if (section.type !== 'day') return {};
  const { lodgings, legs } = dayLodgingLegs(section, reservations);
  const choices = (leg: LodgingLegEnds | null, choice: LodgingLegChoice) => {
    const mode = leg && effectiveLodgingLegMode(choice, leg);
    return { mode, minutes: leg && effectiveLodgingLegMinutes(choice, leg, mode ?? section.travelMode) };
  };
  const start = choices(legs.start, section.startLeg);
  const end = choices(legs.end, section.endLeg);
  return prune({
    startLodging: lodgings.start && lodgingRef(lodgings.start),
    endLodging: lodgings.end && lodgingRef(lodgings.end),
    startLegMode: start.mode,
    startLegMinutes: start.minutes,
    endLegMode: end.mode,
    endLegMinutes: end.minutes,
  });
}

/** `reservations`: the trip's, for the lodgings a day starts and ends at. */
export function compactSection(section: Section, reservations: Reservation[] = [], photos: Map<string, number> = new Map()) {
  const next = nextPlaceIds(section);
  return {
    id: section.id,
    type: section.type,
    // Days are untitled by default: their date names them.
    ...prune({
      title: section.title,
      subtitle: section.subtitle,
      date: section.date,
      stageTitle: section.stageTitle,
      color: section.color,
      stageScheme: section.stageScheme,
    }),
    ...(section.type === 'checklist' ? {} : { travelMode: section.travelMode }),
    ...lodgingFields(section, reservations),
    items: section.items.map((item) =>
      compactItem(item, next.get(item.id), section.travelMode, photos.get(item.id), reservations),
    ),
  };
}

/** A section's order in short: enough to see where an edit landed without re-reading the trip. */
export function sectionOutline(section: Section) {
  return {
    id: section.id,
    type: section.type,
    ...prune({ title: section.title, date: section.date }),
    items: section.items.map((item) =>
      prune({
        id: item.id,
        kind: item.type,
        name: item.place?.name ?? (item.text.length > 60 ? `${item.text.slice(0, 57)}…` : item.text),
        startTime: item.startTime,
      }),
    ),
  };
}

export function sectionsOverview(trip: TripDetail) {
  return trip.sections.map((section) =>
    prune({ id: section.id, type: section.type, title: section.title, date: section.date, itemCount: section.items.length }),
  );
}

export function compactReservation(reservation: Reservation, attachmentCount = 0) {
  return prune({
    id: reservation.id,
    type: reservation.type,
    title: reservation.title,
    confirmationCode: reservation.confirmationCode,
    startAt: reservation.startAt,
    endAt: reservation.endAt,
    place: reservation.place ? compactPlace(reservation.place) : null,
    details: Object.keys(reservation.details).length ? reservation.details : null,
    cost: reservation.cost,
    costSplit: reservation.costSplit,
    ownCost: reservation.costSplit && reservation.cost !== null ? ownShare(reservation.cost, reservation.costSplit) : null,
    notes: reservation.notes,
    attachmentCount: attachmentCount || null,
  });
}

export function compactExpense(expense: Expense) {
  return prune({
    id: expense.id,
    title: expense.title,
    amount: expense.amount,
    category: expense.category,
    date: expense.date,
    itemId: expense.itemId,
    split: expense.split,
    ownAmount: expense.split ? ownShare(expense.amount, expense.split) : null,
    notes: expense.notes,
  });
}

/**
 * Totals as the budget view adds them up: manual expenses plus the costs entered on reservations, each
 * with the user's own part of a shared amount.
 */
export function expenseSummary(trip: TripDetail) {
  const byCategory = new Map<string, number>();
  const add = (category: string, amount: number) => byCategory.set(category, (byCategory.get(category) ?? 0) + cents(amount));
  const own = (amount: number, split: CostSplit | null) => cents(ownShare(amount, split));
  for (const expense of trip.expenses) add(expense.category, ownShare(expense.amount, expense.split));
  // A reservation's cost counts under its type's category, as in the budget view.
  const booked = trip.reservations.filter((r) => r.cost !== null && r.cost > 0);
  for (const r of booked) add(RESERVATION_EXPENSE_CATEGORIES[r.type], ownShare(r.cost!, r.costSplit));
  const expenses = trip.expenses.reduce((sum, e) => sum + own(e.amount, e.split), 0);
  const reservations = booked.reduce((sum, r) => sum + own(r.cost!, r.costSplit), 0);
  const total = expenses + reservations;
  const full = trip.expenses.reduce((sum, e) => sum + cents(e.amount), 0) + booked.reduce((sum, r) => sum + cents(r.cost!), 0);
  return {
    currency: trip.currency,
    budget: trip.budget,
    expenseCount: trip.expenses.length,
    expensesTotal: expenses / 100,
    reservationCostsTotal: reservations / 100,
    total: total / 100,
    // Only when something is shared: the whole amounts, the others' parts included.
    ...(full !== total ? { fullAmountsTotal: full / 100 } : {}),
    ...(trip.budget !== null ? { remaining: (cents(trip.budget) - total) / 100 } : {}),
    // Largest first, like the budget view.
    byCategory: Object.fromEntries([...byCategory].sort((a, b) => b[1] - a[1]).map(([category, sum]) => [category, sum / 100])),
  };
}

/** The planning view of a whole trip. */
export function compactTrip(trip: TripDetail) {
  const photos = photoCounts(trip);
  const attachments = new Map<string, number>();
  for (const a of trip.attachments)
    if (a.reservationId) attachments.set(a.reservationId, (attachments.get(a.reservationId) ?? 0) + 1);
  const stages = tripStages(trip.sections).map((stage) => ({
    title: stage.title,
    startSectionId: stage.id,
    startDate: stage.startDate,
    endDate: stage.endDate,
    dayCount: stage.days.length,
  }));
  return {
    trip: compactTripMeta(trip),
    // Left out like any field that is not set: most trips have none.
    ...(stages.length > 0 ? { stages } : {}),
    sections: trip.sections.map((section) => compactSection(section, trip.reservations, photos)),
    reservations: trip.reservations.map((r) => compactReservation(r, attachments.get(r.id))),
    expenses: expenseSummary(trip),
    assignedPhotoCount: trip.photos.length,
  };
}

export function compactSavedPlace(saved: SavedPlace, from?: LatLng) {
  return prune({
    id: saved.id,
    ...compactPlace(saved.place),
    notes: saved.notes,
    distanceKm: from ? km(haversineMeters(from, saved.place)) : null,
  });
}
