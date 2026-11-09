// Data shapes exchanged between server and web client.

import type { DayMetrics, Track, TrackSource } from './activity';
import type { CostSplit } from './budget';
import type { StageScheme } from './colors';
import type { LegLines, TransitPlan } from './transit';

export const TRAVEL_MODES = ['DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

export const SECTION_TYPES = ['list', 'day', 'checklist'] as const;
export type SectionType = (typeof SECTION_TYPES)[number];

export const ITEM_TYPES = ['place', 'note', 'todo'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/**
 * How much a place of a trip weighs: a station only passed through or changed at ('transit'), an
 * ordinary one, or a highlight. Transit steps back (smaller, no stay, no rating, not visited),
 * highlights stand out. Notes and todos are always 'normal'.
 */
export const PLACE_KINDS = ['transit', 'normal', 'highlight'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** German names of the place kinds, for the badges in the plan and the descriptions in the map export. */
export const PLACE_KIND_LABELS: Record<PlaceKind, string> = {
  transit: 'Transit-Station',
  normal: 'Station',
  highlight: 'Highlight',
};

/**
 * What a restaurant's food is rated by, each in whole stars (MIN_RATING–MAX_RATING). Their mean is
 * the place's overall rating while the user gives none of their own (see effectiveRating).
 */
export const FOOD_CRITERIA = ['taste', 'service', 'ambience', 'value'] as const;
export type FoodCriterion = (typeof FOOD_CRITERIA)[number];

export const FOOD_CRITERION_LABELS: Record<FoodCriterion, string> = {
  taste: 'Geschmack',
  service: 'Service',
  ambience: 'Ambiente',
  value: 'Preis-Leistung',
};

/** A restaurant's stars by criterion; null: not rated. */
export type FoodRating = Record<FoodCriterion, number | null>;

/** No criterion rated: what every place starts with. */
export const NO_FOOD_RATING: FoodRating = { taste: null, service: null, ambience: null, value: null };

export const RESERVATION_TYPES = ['flight', 'lodging', 'rental_car', 'restaurant', 'transport', 'activity', 'other'] as const;
export type ReservationType = (typeof RESERVATION_TYPES)[number];

/** German names of the reservation types, shared by the planner, the calendar and the map export. */
export const RESERVATION_TYPE_LABELS: Record<ReservationType, string> = {
  flight: 'Flug',
  lodging: 'Unterkunft',
  rental_car: 'Mietwagen',
  restaurant: 'Restaurant',
  transport: 'Zug / Bus / Fähre',
  activity: 'Aktivität / Tickets',
  other: 'Sonstiges',
};

/** An extra reservation field, stored in `Reservation.details` under `key`. */
export interface ReservationDetailField {
  key: string;
  /** German name, used by the form, the print view and the exports alike. */
  label: string;
  placeholder?: string;
  /** An IANA zone for the calendar export, when start or end is not in the trip's (or place's) zone. */
  timeZone?: boolean;
}

/** Detail keys that steer the export instead of describing the booking. */
export const RESERVATION_ZONE_KEYS = ['startZone', 'endZone'] as const;

const zoneFields = (start: string, end: string): ReservationDetailField[] => [
  { key: 'startZone', label: `Zeitzone ${start}`, timeZone: true },
  { key: 'endZone', label: `Zeitzone ${end}`, timeZone: true },
];

/** The extra fields of each reservation type. */
export const RESERVATION_DETAIL_FIELDS: Record<ReservationType, ReservationDetailField[]> = {
  flight: [
    { key: 'flightNumber', label: 'Flugnummer', placeholder: 'TP 571' },
    { key: 'from', label: 'Von', placeholder: 'FRA' },
    { key: 'to', label: 'Nach', placeholder: 'LIS' },
    { key: 'seat', label: 'Sitzplatz' },
    ...zoneFields('Abflug', 'Ankunft'),
  ],
  lodging: [{ key: 'guests', label: 'Gäste' }],
  rental_car: [
    { key: 'dropoff', label: 'Rückgabeort' },
    { key: 'car', label: 'Fahrzeug' },
  ],
  restaurant: [{ key: 'guests', label: 'Personen' }],
  transport: [
    { key: 'from', label: 'Von' },
    { key: 'to', label: 'Nach' },
    { key: 'seat', label: 'Platz / Wagen' },
    ...zoneFields('Abfahrt', 'Ankunft'),
  ],
  activity: [],
  other: [],
};

export const EXPENSE_CATEGORIES = [
  'flights',
  'lodging',
  'transport',
  'food',
  'activities',
  'sightseeing',
  'shopping',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** The budget category a reservation's cost counts under (the budget view and the MCP summary alike). */
export const RESERVATION_EXPENSE_CATEGORIES: Record<ReservationType, ExpenseCategory> = {
  flight: 'flights',
  lodging: 'lodging',
  rental_car: 'transport',
  restaurant: 'food',
  transport: 'transport',
  activity: 'activities',
  other: 'other',
};

export const PLACES_PROVIDERS = ['google', 'mock', 'disabled'] as const;
export type PlacesProviderName = (typeof PLACES_PROVIDERS)[number];

export const RECOMMENDATION_CATEGORIES = ['attractions', 'restaurants', 'cafes', 'bars', 'museums', 'nature'] as const;
export type RecommendationCategory = (typeof RECOMMENDATION_CATEGORIES)[number];

export interface User {
  id: string;
  email: string;
  name: string;
}

/** What an item or reservation remembers about a Google place, so lists and the map render without refetching. */
export interface PlaceSnapshot {
  placeId: string | null;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  rating: number | null;
  ratingCount: number | null;
  photoName: string | null;
  category: string | null;
  googleMapsUri: string | null;
}

export interface PlaceDetails extends PlaceSnapshot {
  website: string | null;
  phone: string | null;
  openingHours: string[];
  summary: string | null;
  photos: PlacePhoto[];
  priceLevel: number | null;
  types: string[];
}

export interface PlacePhoto {
  name: string;
  attributions: { name: string; uri: string | null }[];
}

export interface AutocompleteSuggestion {
  placeId: string;
  primaryText: string;
  secondaryText: string;
  types: string[];
}

export interface Item {
  id: string;
  sectionId: string;
  type: ItemType;
  position: number;
  text: string;
  notes: string;
  startTime: string | null;
  endTime: string | null;
  checked: boolean;
  place: PlaceSnapshot | null;
  /**
   * Travel mode chosen for the leg from this place to `legTo`. It only applies while `legTo` is the
   * place that actually follows (see effectiveLegMode); otherwise the day's mode is used.
   */
  legMode: TravelMode | null;
  legTo: string | null;
  /**
   * Travel time in minutes entered by hand for the leg from this place (e.g. read from Google Maps,
   * where the Routes API has no transit). Like `legMode`, it belongs to the leg it was entered for:
   * it only applies while `legMinutesTo` follows and the leg still has `legMinutesMode` (see
   * effectiveLegMinutes); otherwise the route's own time is used.
   */
  legMinutes: number | null;
  legMinutesTo: string | null;
  legMinutesMode: TravelMode | null;
  /**
   * Left out of the map (no marker, no route line, not part of the fitted view), e.g. a stopover on
   * another continent; it stays in the plan.
   */
  hiddenOnMap: boolean;
  /** Places: how much it weighs in the plan, on the map and in the timeline (see PLACE_KINDS). */
  placeKind: PlaceKind;
  /** How it was, in whole stars (1–5); null: not rated (a restaurant then counts its food, see effectiveRating). */
  rating: number | null;
  /** Places: marked as a restaurant, whatever its kind; its food then gets stars of its own. */
  restaurant: boolean;
  /** The food by criterion. Kept, unseen, while the place is no restaurant (unmarked, or a transit station). */
  foodRating: FoodRating;
  /**
   * A stop at one of the trip's lodgings during a day (its reservation's id), e.g. a rest at the hotel
   * between two places: its place is the lodging's, kept in step with it. Legs run through it like
   * through any place, but it is no station of the day (see isStation). Null for every other item, and
   * for a former stop that stays as the place it was: its booking was deleted, lost its place or is no
   * lodging any more, or its day was dropped from the trip (its items go to a list).
   */
  lodgingId: string | null;
  createdAt: string;
}

/**
 * What was chosen by hand for a leg to or from a lodging (see lodgingLegs), like an item's leg
 * fields: each value belongs to the leg it was chosen for, named by its two ends (a lodging's
 * reservation id, a place's item id), and a time also to the mode it was read for. It applies only
 * while the day still has that leg (see effectiveLodgingLegMode and effectiveLodgingLegMinutes).
 */
export interface LodgingLegChoice {
  legMode: TravelMode | null;
  legFrom: string | null;
  legTo: string | null;
  legMinutes: number | null;
  legMinutesFrom: string | null;
  legMinutesTo: string | null;
  legMinutesMode: TravelMode | null;
}

export interface Section {
  id: string;
  type: SectionType;
  title: string;
  subtitle: string;
  /** ISO date (YYYY-MM-DD), only for day sections. */
  date: string | null;
  /**
   * Day sections: a stage ("Etappe", e.g. "Tokio") starts at this day under this name and runs until
   * the next day that starts one, or to the trip's end (see tripStages). Null: the day continues the
   * stage before it (before the first stage it belongs to none). Always null for lists and checklists.
   */
  stageTitle: string | null;
  /** Day sections: its own colour (#rrggbb); null takes the stage's scheme or the palette (see dayColors). */
  color: string | null;
  /** The day starting a stage: how the stage colours its days; null: each day by itself. */
  stageScheme: StageScheme | null;
  position: number;
  travelMode: TravelMode;
  items: Item[];
  /** Day sections: the choices for the leg from the lodging the day starts at. */
  startLeg: LodgingLegChoice;
  /** Day sections: the choices for the leg to the lodging the day ends at. */
  endLeg: LodgingLegChoice;
}

export interface Destination {
  name: string;
  placeId: string | null;
  lat: number;
  lng: number;
}

export const COVER_KINDS = ['google', 'immich', 'upload'] as const;
export type CoverKind = (typeof COVER_KINDS)[number];

/** Vertical focal point of a cover (object-position y, 0 = top, 100 = bottom) when it is cropped to a banner. */
export const DEFAULT_COVER_POSITION = 50;

/**
 * The trip's cover picture: a Google photo (of the destination or a place of the trip), a photo of the
 * trip's Immich album, or an uploaded image. `version` changes with the picture, so its URL can be cached.
 */
export type TripCover =
  /** `credit`: the photo's authors, to be named next to it (empty when unknown: then "Google"). */
  | { kind: 'google'; photoName: string; credit: PlacePhoto['attributions']; position: number }
  /** `assetId` is blank behind a public link, like its photos' ids. */
  | { kind: 'immich'; assetId: string; version: string; position: number }
  | { kind: 'upload'; version: string; position: number };

export interface Trip {
  id: string;
  title: string;
  destination: Destination;
  startDate: string;
  endDate: string;
  /**
   * IANA zone for the calendar export (from the destination): places use their own zone, this one
   * covers notes and reservations without a place. Null: times are meant as written (floating).
   */
  timeZone: string | null;
  notes: string;
  /** Null: no picture (a destination without Google photos). */
  cover: TripCover | null;
  budget: number | null;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface TripSummary extends Trip {
  placeCount: number;
}

export interface Reservation {
  id: string;
  type: ReservationType;
  title: string;
  confirmationCode: string;
  /** Local date-time (YYYY-MM-DDTHH:mm) at the place of the reservation. */
  startAt: string | null;
  endAt: string | null;
  place: PlaceSnapshot | null;
  details: Record<string, string>;
  cost: number | null;
  /** How the cost is shared; null: paid alone. Only the own part counts towards the budget. */
  costSplit: CostSplit | null;
  notes: string;
  createdAt: string;
}

export interface Expense {
  id: string;
  title: string;
  amount: number;
  category: ExpenseCategory;
  date: string | null;
  itemId: string | null;
  /** How the amount is shared; null: paid alone. Only the own part counts towards the budget. */
  split: CostSplit | null;
  notes: string;
  createdAt: string;
}

export interface Attachment {
  id: string;
  reservationId: string | null;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

/** A place on the user's own list ("Merkliste"): somewhere to go one day, not yet part of a trip. */
export interface SavedPlace {
  id: string;
  place: PlaceSnapshot;
  notes: string;
  createdAt: string;
}

/** A photo from the photo library (Immich), assigned to a place of the plan. */
export interface ItemPhoto {
  id: string;
  itemId: string;
  /** Immich asset id. */
  assetId: string;
  /** Local time the photo was taken (YYYY-MM-DDTHH:mm), when known. */
  takenAt: string | null;
  /**
   * Left out of the presentation and the public link; it stays assigned and the owner still sees it
   * in the planner. Belongs to the photo, so it stays when the photo moves to another place.
   */
  hidden: boolean;
}

/** An album in the photo library. */
export interface PhotoAlbum {
  id: string;
  name: string;
  assetCount: number;
  /** First and last day of the album's photos (YYYY-MM-DD); null for an empty album. */
  startDate: string | null;
  endDate: string | null;
  coverAssetId: string | null;
  /** Shared with or by other Immich users. */
  shared: boolean;
}

/** A photo of an album, with what assigning it to a place needs. */
export interface PhotoAsset {
  id: string;
  fileName: string;
  /** Local time the photo was taken (YYYY-MM-DDTHH:mm), as the camera recorded it. */
  takenAt: string | null;
  lat: number | null;
  lng: number | null;
}

export interface TripDetail extends Trip {
  /** A calendar subscription link exists (the link itself is only shown once, when created). */
  calendarFeedActive: boolean;
  /** A public link to the presentation exists (shown once, like the calendar link); `notes`: it shows the places' notes. */
  publicShare: { notes: boolean } | null;
  /** The Immich album the trip's photos come from. */
  photoAlbumId: string | null;
  /** Photos assigned to places, oldest first, hidden ones included. Photos of removed places are left out. */
  photos: ItemPhoto[];
  sections: Section[];
  reservations: Reservation[];
  expenses: Expense[];
  attachments: Attachment[];
  /** The legs' own ways: typed, drawn or from GPX files (see Track). Ways of days come with TripActivity. */
  tracks: Track[];
  /** The lines chosen by hand for legs by public transport (Tokyo). */
  legLines: LegLines[];
  /** Steps, distance and sleep per day, imported or typed; days without numbers are left out. */
  dayMetrics: DayMetrics[];
}

/** Every change inside a trip answers with the whole updated trip; creations also name the new record. */
export interface TripMutationResult {
  trip: TripDetail;
  id?: string;
}

/** A photo of the public link: without its Immich id (blank) and without the flag, as hidden ones are left out. */
export type PublicPhoto = Omit<ItemPhoto, 'hidden'>;

/** A photo as the presentation (and the public plan) shows it: the owner's, or the public link's. */
export type PresentedPhoto = PublicPhoto & Partial<Pick<ItemPhoto, 'hidden'>>;

/** What the presentation (and the public plan) shows of a trip: the owner's, or the public link's (`PublicTrip`). */
export type PresentedTrip = Pick<TripDetail, 'title' | 'destination' | 'startDate' | 'endDate' | 'cover' | 'sections'> & {
  photos: PresentedPhoto[];
};

/**
 * A trip behind a public link: days and lists with their places only (no notes or to-dos, no
 * bookings, costs, files or trip notes); the places' notes only when the link was made with them;
 * no hidden photos; lists left empty without their title.
 */
export type PublicTrip = Omit<PresentedTrip, 'photos'> & { photos: PublicPhoto[] };

/** A new public presentation link: the secret path is only ever returned here. */
export interface ShareLinkResult {
  trip: TripDetail;
  /** App path of the presentation, e.g. "/share/<token>". */
  path: string;
}

/** A new calendar subscription: the secret path is only ever returned here. */
export interface CalendarFeedResult {
  trip: TripDetail;
  /** Server-relative path of the feed, e.g. "/api/calendar/<token>.ics". */
  path: string;
}

/** How a leg is travelled: mode, time, distance and line, wherever it runs. */
export interface LegRoute {
  mode: TravelMode;
  durationSeconds: number;
  distanceMeters: number;
  /** Google encoded polyline, null when the leg is only estimated. */
  polyline: string | null;
  /** True when the leg comes from a straight-line estimate instead of the Routes API. */
  estimated: boolean;
  /**
   * The mode whose route is shown instead of `mode` (the car route for a transit leg Google cannot
   * route); null when the leg is the requested mode's own route or an estimate.
   */
  fallbackMode: TravelMode | null;
  /**
   * `durationSeconds` is the travel time entered by hand for this leg instead of the route's;
   * distance and polyline still come from the route (or the estimate, or the stand-in route).
   */
  manual: boolean;
  /**
   * The leg has its own way (see Track): distance and, unless only a length was typed, the line come
   * from it instead of the route. Null: the route's.
   */
  track: { id: string; source: TrackSource } | null;
  /**
   * The leg by public transport on a network of our own (Tokyo, where Google has no transit): lines,
   * transfers, an estimated time; time, distance and line above come from it unless set by hand or
   * by the leg's own way. Null elsewhere, or for other modes.
   */
  transit: TransitPlan | null;
  /** The line ids chosen by hand for this leg, whether or not a connection on them was found. */
  lineChoice: string[] | null;
}

/** A leg between two consecutive places of a section. */
export interface RouteSegment extends LegRoute {
  fromItemId: string;
  toItemId: string;
}

/** One end of a leg to or from a lodging: a place of the day (its item id) or a lodging (its reservation id). */
export interface LegStopRef {
  type: 'place' | 'lodging';
  id: string;
}

/** A leg between a day and one of its lodgings (see lodgingLegs). */
export interface LodgingSegment extends LegRoute {
  from: LegStopRef;
  to: LegStopRef;
}

export interface SectionRoute {
  sectionId: string;
  mode: TravelMode;
  /** The legs between the section's places, in order. */
  segments: RouteSegment[];
  /** From the lodging of the night before to the day's first place; null without one. */
  start: LodgingSegment | null;
  /**
   * From the day's last place to the lodging of the night after (on a day without places that moves
   * on: from the lodging of the night before); null without one.
   */
  end: LodgingSegment | null;
}

export interface AppConfig {
  placesProvider: PlacesProviderName;
  /** Browser key for the Maps JavaScript API; null disables the map. */
  mapsApiKey: string | null;
  mapId: string | null;
  registrationOpen: boolean;
  /** Registration asks for the server's SETUP_TOKEN. */
  setupTokenRequired: boolean;
  /** Photo library (Immich) for the signed-in user; null when it is not set up or not theirs. */
  photos: { webUrl: string } | null;
  /** Sign-in through an OpenID Connect provider (Authentik), with its name for the button; null when not set up. */
  oidc: {
    name: string;
    /**
     * The provider account the signed-in user's account is linked to (its e-mail or username as of the last
     * sign-in there, if the provider sent one), and whether unlinking would leave the account a way in; null when
     * not linked or without a session.
     */
    linked: { account: string | null; canUnlink: boolean } | null;
  } | null;
  /** Sign-in and registration with e-mail and password; false only when OIDC is set up. */
  passwordLogin: boolean;
}

/** Why a sign-in through OIDC came back to the login page (`/login?error=…`); the page has the messages. */
export const OIDC_ERROR_CODES = [
  'oidc_unavailable',
  'oidc_expired',
  'oidc_denied',
  'oidc_failed',
  'oidc_group',
  'oidc_no_email',
  'oidc_email_unverified',
  'oidc_registration_closed',
  'oidc_setup_token',
  'oidc_already_linked',
  'oidc_identity_taken',
] as const;
export type OidcErrorCode = (typeof OIDC_ERROR_CODES)[number];

/** A personal access token for the API and the MCP endpoint (AI assistants); the secret itself is never listed. */
export interface ApiToken {
  id: string;
  name: string;
  createdAt: string;
  /** Updated at most once a minute; null until the token is first used. */
  lastUsedAt: string | null;
  /** Reads only: writing methods and writing MCP tools are refused. */
  readOnly: boolean;
}

/** A new access token: the secret is only ever returned here. */
export interface CreatedApiToken extends ApiToken {
  token: string;
}

/** What a place in `GET /api/visited-places` stands for. */
export type VisitedPlaceKind = 'place' | 'lodging' | 'visit';

/** A point the owner was at on a date: no name and no id, only where and when. */
export interface VisitedPlace {
  date: string;
  lat: number;
  lng: number;
  kind: VisitedPlaceKind;
  /** Only on a planned place the user marked as a highlight (left out otherwise). */
  highlight?: true;
}

/** The answer of `GET /api/visited-places` (the contract with the owner's website, axelcypher/website#15). */
export interface VisitedPlaces {
  since: string;
  until: string;
  places: VisitedPlace[];
}

export interface ApiErrorBody {
  error: string;
  message: string;
  details?: unknown;
}
