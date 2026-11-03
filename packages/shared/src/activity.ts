import type { TransitLineMatch } from './transit';
import type { TravelMode } from './types';

// What happened on a trip beyond the plan: ways travelled (drawn, from a GPX file, from Google Maps
// Timeline), daily numbers (steps, distance, sleep from Samsung Health or Google Fit) and stays.

/** How a way was travelled. Plan legs only know four modes; recorded ways are finer. */
export const MOVE_KINDS = [
  'walk',
  'run',
  'bicycle',
  'car',
  'bus',
  'train',
  'subway',
  'tram',
  'ferry',
  'flight',
  'transit',
  'other',
] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

/** The kind a plan leg of this mode counts as. */
export const MODE_KINDS: Record<TravelMode, MoveKind> = {
  WALK: 'walk',
  BICYCLE: 'bicycle',
  DRIVE: 'car',
  TRANSIT: 'transit',
};

/**
 * Where a way comes from: 'manual' a length typed for a leg (no line), 'drawn' clicked on the map,
 * 'gpx' a recorded file, 'timeline' an import from Google Maps Timeline.
 */
export const TRACK_SOURCES = ['manual', 'drawn', 'gpx', 'timeline'] as const;
export type TrackSource = (typeof TRACK_SOURCES)[number];

/** Where a day's numbers come from. */
export const METRIC_SOURCES = ['samsung', 'fit', 'manual'] as const;
export type MetricSource = (typeof METRIC_SOURCES)[number];

/** The files an import reads. */
export const IMPORT_SOURCES = ['samsung', 'fit', 'timeline'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/**
 * A way travelled. With `fromId`/`toId` it is a leg's own line and length (the leg between those two
 * ends: a place's item id or a lodging's reservation id) and replaces the route's wherever that leg
 * is planned; without, it is a way of the day `date` (an import, a GPX file of a hike).
 */
export interface Track {
  id: string;
  /** The day of a day way; null for a leg's way (it belongs to whatever day plans the leg). */
  date: string | null;
  fromId: string | null;
  toId: string | null;
  kind: MoveKind;
  source: TrackSource;
  name: string;
  /** Google encoded polyline; null for a length typed by hand. */
  polyline: string | null;
  distanceMeters: number;
  durationSeconds: number | null;
  /** Local date-times (YYYY-MM-DDTHH:mm) where known. */
  startAt: string | null;
  endAt: string | null;
  /** For a recorded ride on rails in a network of ours (Tokyo, Kansai, Shinkansen): the lines it ran along. */
  lines: TransitLineMatch[] | null;
  createdAt: string;
}

/**
 * A day's own numbers, merged from its sources field by field: typed values first, then the newest
 * import. Sleep is the night that starts on this day's evening (local times).
 */
export interface DayMetrics {
  date: string;
  steps: number | null;
  distanceMeters: number | null;
  sleepStart: string | null;
  sleepEnd: string | null;
  /** The sources with numbers for the day, the one that wins first ('manual': typed by hand). */
  sources: MetricSource[];
  /** What was typed by hand for the day (null fields: none typed), for editing. */
  typed: Pick<DayMetrics, 'steps' | 'distanceMeters' | 'sleepStart' | 'sleepEnd'> | null;
}

/** A stay somewhere, as Google Maps Timeline recorded it; linked to the plan's place where it matches. */
export interface Visit {
  id: string;
  date: string;
  name: string;
  lat: number;
  lng: number;
  placeId: string | null;
  itemId: string | null;
  /** At one of the trip's lodgings: its nights are no activity. */
  atLodging: boolean;
  /** Local date-times (YYYY-MM-DDTHH:mm). */
  startAt: string;
  endAt: string;
}

/** Recorded ways of days and stays: loaded apart from the trip, as Timeline lines can be large. */
export interface TripActivity {
  /** Ways of days (Timeline, GPX, drawn), oldest first. */
  tracks: Track[];
  visits: Visit[];
}

/** A day of the trip starts at 4 in the morning: the ride home at 00:30 still belongs to the evening before. */
export const DAY_START_HOUR = 4;

// ------------------------------------------------------------ imports

/** One day of an import; fields an export does not have are left out. */
export interface ImportedDay {
  date: string;
  steps?: number;
  distanceMeters?: number;
  /** The night that starts on this day's evening, local date-times (YYYY-MM-DDTHH:mm). */
  sleepStart?: string;
  sleepEnd?: string;
}

export interface ImportedTrack {
  /** The local day the way started on. */
  date: string;
  kind: MoveKind;
  polyline: string;
  distanceMeters: number;
  durationSeconds: number | null;
  startAt: string | null;
  endAt: string | null;
}

export interface ImportedVisit {
  date: string;
  name: string;
  lat: number;
  lng: number;
  placeId: string | null;
  startAt: string;
  endAt: string;
}

/** What the browser read from export files, sent to the server; times are local at the place. */
export interface ImportPayload {
  source: ImportSource;
  days: ImportedDay[];
  tracks: ImportedTrack[];
  visits: ImportedVisit[];
}

/** Caps of one import: a long trip's Timeline stays well inside. */
export const MAX_IMPORT_DAYS = 400;
export const MAX_IMPORT_TRACKS = 5000;
export const MAX_IMPORT_VISITS = 5000;
/** An encoded line of a few thousand points. */
export const MAX_POLYLINE_LENGTH = 200_000;

// ---------------------------------------------------------- activities

/** What a place is for, from its Google category (as Google names it in German or English). */
export const ACTIVITY_GROUPS = [
  'food',
  'nightlife',
  'sights',
  'museums',
  'nature',
  'shopping',
  'lodging',
  'transport',
  'other',
] as const;
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number];

// Checked in this order: a "Café-Bar" is food, a "Bahnhofsmuseum" a museum before a station.
const GROUP_PATTERNS: [ActivityGroup, RegExp][] = [
  ['museums', /museum|galerie|gallery|ausstellung|aquarium|planetarium/],
  [
    'food',
    /restaurant|café|cafe|kaffee|coffee|bäckerei|bakery|konditorei|imbiss|izakaya|ramen|sushi|essen|food|pizzeria|bistro|eis|ice cream|dessert|teehaus|tea house|brauerei|brewery|frühstück|breakfast|snack|grill|steak/,
  ],
  ['nightlife', /\bbar\b|bar$|kneipe|pub|club|nachtclub|lounge|karaoke|weinbar|wine bar/],
  ['lodging', /hotel|hostel|pension|ryokan|unterkunft|lodging|apartment|ferienwohnung|resort|gasthaus|inn\b/],
  [
    'transport',
    /bahnhof|station|flughafen|airport|haltestelle|stop\b|hafen|port\b|fähr|ferry|terminal|parkplatz|parking|tankstelle|autovermietung|car rental/,
  ],
  [
    'nature',
    /park|garten|garden|strand|beach|berg|mountain|see\b|lake|wald|forest|wasserfall|waterfall|aussichtspunkt|viewpoint|natur|nature|wander|hiking|insel|island|zoo|onsen|bucht|bay|fluss|river|schlucht|gorge|vulkan|volcano/,
  ],
  [
    'shopping',
    /geschäft|laden|shop|store|einkauf|mall|markt|market|boutique|kaufhaus|department|outlet|buchhandlung|bookstore|supermarkt|supermarket/,
  ],
  [
    'sights',
    /sehenswürdigkeit|attraktion|attraction|tempel|temple|schrein|shrine|kirche|church|kathedrale|cathedral|burg|castle|schloss|palace|palast|denkmal|monument|turm|tower|brücke|bridge|platz|square|altstadt|historic|historisch|kloster|monastery|moschee|mosque|ruine|ruins|viertel|district|theater|theatre|oper|opera|stadion|stadium|freizeitpark|amusement|wahrzeichen|landmark/,
  ],
];

/** The activity group of a place category; 'other' when the category says nothing known (or is null). */
export function activityGroup(category: string | null): ActivityGroup {
  if (!category) return 'other';
  const name = category.toLowerCase();
  for (const [group, pattern] of GROUP_PATTERNS) if (pattern.test(name)) return group;
  return 'other';
}

/**
 * The kind of food a food place stands for, from its category: "Ramen-Restaurant" → "Ramen",
 * "Sushi Restaurant" → "Sushi", "Café" stays "Café"; a plain "Restaurant" is just that.
 */
export function cuisine(category: string): string {
  const name = category
    .replace(/[-\s]*restaurant$/i, '')
    .replace(/^restaurant[-\s]*(für\s+)?/i, '')
    .trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Restaurant';
}

/** Ratings of what was experienced: whole stars. */
export const MIN_RATING = 1;
export const MAX_RATING = 5;
