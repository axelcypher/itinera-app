import { zonedDate, type VisitedPlace, type VisitedPlaceKind } from '@itinera/shared';
import type { Db } from '../db/database';

/** One row of the query, before the planned places of days not yet over are left out. */
interface VisitedRow {
  date: string;
  lat: number | null;
  lng: number | null;
  kind: VisitedPlaceKind;
  /** 1 for a planned place marked as a highlight. */
  highlight: number;
  /** The trip's zone, for planned places only. */
  time_zone: string | null;
}

const KIND_ORDER: Record<VisitedPlaceKind, number> = { visit: 0, place: 1, lodging: 2 };

/**
 * Where the user was between two dates (both included), across all their own trips: the places planned
 * on days (not lists, not deleted), the lodgings with a place (on their check-in day) and the stays
 * Google Maps Timeline recorded. A planned place counts once its day is over in the trip's time zone
 * (UTC for a trip without one), as the contract with the website has it ("vergangener Tage"); lodgings
 * and recorded stays count by their date alone. Transit stations (only passed through or changed at)
 * are no places visited, nor are stops at a lodging (the lodging counts itself); highlights say so. No
 * names and no ids: only where and when.
 */
export function visitedPlaces(db: Db, userId: string, since: string, until: string): VisitedPlace[] {
  const rows = db
    .prepare(
      `SELECT s.date AS date, json_extract(i.place_json, '$.lat') AS lat, json_extract(i.place_json, '$.lng') AS lng,
              'place' AS kind, i.place_kind = 'highlight' AS highlight, t.time_zone AS time_zone
       FROM items i
       JOIN sections s ON s.id = i.section_id
       JOIN trips t ON t.id = i.trip_id
       WHERE t.owner_id = @userId AND s.type = 'day' AND i.type = 'place' AND i.deleted_at IS NULL
         AND i.place_kind != 'transit' AND i.lodging_id IS NULL AND i.place_json IS NOT NULL
         AND s.date BETWEEN @since AND @until
       UNION ALL
       SELECT substr(r.start_at, 1, 10), json_extract(r.place_json, '$.lat'), json_extract(r.place_json, '$.lng'),
              'lodging', 0, NULL
       FROM reservations r
       JOIN trips t ON t.id = r.trip_id
       WHERE t.owner_id = @userId AND r.type = 'lodging' AND r.place_json IS NOT NULL AND r.start_at IS NOT NULL
         AND substr(r.start_at, 1, 10) BETWEEN @since AND @until
       UNION ALL
       SELECT v.date, v.lat, v.lng, 'visit', 0, NULL
       FROM visits v
       JOIN trips t ON t.id = v.trip_id
       WHERE t.owner_id = @userId AND v.date BETWEEN @since AND @until`,
    )
    .all({ userId, since, until }) as VisitedRow[];

  const now = new Date();
  const todayByZone = new Map<string, string>();
  const today = (zone: string | null) => {
    const key = zone ?? 'UTC';
    let date = todayByZone.get(key);
    if (!date) {
      date = zonedDate(now, key);
      todayByZone.set(key, date);
    }
    return date;
  };

  return rows
    .filter(
      (row): row is VisitedRow & { lat: number; lng: number } =>
        Number.isFinite(row.lat) && Number.isFinite(row.lng) && (row.kind !== 'place' || row.date < today(row.time_zone)),
    )
    .map(({ date, lat, lng, kind, highlight }): VisitedPlace => ({
      date,
      lat,
      lng,
      kind,
      ...(highlight ? { highlight: true } : {}),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.lat - b.lat || a.lng - b.lng);
}
