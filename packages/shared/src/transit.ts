// Public transport where Google's Routes API has none (Japan: Tokyo, Kansai, the Shinkansen): rides on the rail network from
// OpenStreetMap data, with lines, transfers and an estimated time.

/** Shown wherever a plan or match from the network appears (the data is OpenStreetMap's, ODbL). */
export const TRANSIT_ATTRIBUTION = '© OpenStreetMap-Mitwirkende (ODbL)';

/** What a line runs as, from its OpenStreetMap route type. */
export const TRANSIT_LINE_KINDS = ['subway', 'train', 'monorail', 'tram', 'light_rail'] as const;
export type TransitLineKind = (typeof TRANSIT_LINE_KINDS)[number];

/** One ride on one line, from boarding to getting off. */
export interface TransitRide {
  lineId: string;
  /** The line's own name, as written locally (e.g. "銀座線"); `lineNameEn` where known ("Ginza Line"). */
  lineName: string;
  lineNameEn: string | null;
  operator: string | null;
  /** The line's colour (#rrggbb), where the data has one. */
  color: string | null;
  kind: TransitLineKind;
  /** The line's code on station signs ("G", "JY"), where it has one. */
  lineRef: string | null;
  fromStation: string;
  toStation: string;
  /** Stops travelled (not counting the one boarded at). */
  stops: number;
  minutes: number;
  /** Google encoded line along the track (or the stations, without track geometry). */
  polyline: string;
}

/** How a leg is travelled by public transport on the network: walk, ride(s), walk. */
export interface TransitPlan {
  /** The network the plan comes from, for the attribution ("© OpenStreetMap-Mitwirkende"). */
  network: 'japan';
  /** Door to door: walking to and from the stations, rides, transfers. */
  minutes: number;
  walkMeters: number;
  /** Beyond walking reach of a Shinkansen station (outside Tokyo and Kansai): by local bus or taxi, estimated. */
  localMeters: number;
  rides: TransitRide[];
  /** Door to door: walks and rides joined. */
  polyline: string;
  distanceMeters: number;
  /** Planned on the lines chosen for the leg (LegLines); false: found without them. */
  chosen: boolean;
}

/** A line of the network, as offered for choosing a leg's lines. */
export interface TransitLine {
  id: string;
  /** The code on station signs ("G", "JY"), where it has one. */
  ref: string | null;
  name: string;
  nameEn: string | null;
  operator: string | null;
  color: string | null;
  kind: TransitLineKind;
  /** Asked for with a leg's ends: the line stops near one of them (such lines come first). */
  near?: boolean;
}

/** The lines chosen by hand for the leg between two places or lodgings (their ids). */
export interface LegLines {
  fromId: string;
  toId: string;
  lineIds: string[];
}

/** At most this many lines may be chosen for one leg. */
export const MAX_LEG_LINES = 6;

/**
 * How a line's code is framed, as on Tokyo's station signs: subway lines in a circle (Tokyo Metro,
 * Toei, Yokohama), railways in a rounded square (JR, the private railways).
 */
export const lineBadgeShape = (kind: TransitLineKind): 'circle' | 'square' => (kind === 'subway' ? 'circle' : 'square');

/** A recorded way assigned to the lines it ran along (Timeline imports), longest part first. */
export interface TransitLineMatch {
  lineId: string;
  lineName: string;
  lineNameEn: string | null;
  operator: string | null;
  color: string | null;
  /** The line's code and kind (for its badge); added when read, so older imports have them too. */
  lineRef: string | null;
  lineKind: TransitLineKind | null;
  meters: number;
}
