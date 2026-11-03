// Public transport where Google's Routes API has none (Tokyo): rides on the rail network from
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
  network: 'tokyo';
  /** Door to door: walking to and from the stations, rides, transfers. */
  minutes: number;
  walkMeters: number;
  rides: TransitRide[];
  /** Door to door: walks and rides joined. */
  polyline: string;
  distanceMeters: number;
}

/** A recorded way assigned to the lines it ran along (Timeline imports), longest part first. */
export interface TransitLineMatch {
  lineId: string;
  lineName: string;
  lineNameEn: string | null;
  operator: string | null;
  color: string | null;
  meters: number;
}
