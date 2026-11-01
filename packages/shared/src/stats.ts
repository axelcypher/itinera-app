import type { Item, PhotoAsset, Section } from './types';

/**
 * Heat points are summed per cell of a 0.001° grid: about 110 m north–south (a little less east–west
 * away from the equator), fine enough for a city map, coarse enough to keep thousands of photos small.
 */
export const HEAT_CELLS_PER_DEGREE = 1000;

/** One cell of the heatmap: its centre, the day it belongs to (null: undated) and its weight. */
export interface HeatCell {
  lat: number;
  lng: number;
  date: string | null;
  weight: number;
}

export interface PhotoDayCount {
  date: string;
  count: number;
}

/** The numbers of an album's photos, with their locations summed up for the heatmap. */
export interface PhotoStats {
  /** Located photos per day and grid cell; a photo weighs 1. */
  heat: HeatCell[];
  total: number;
  /** Photos with a GPS position. */
  located: number;
  /** Photos per day they were taken (local camera time), oldest first; undated photos are left out. */
  byDate: PhotoDayCount[];
}

/**
 * What only the server can tell the map's statistics: the linked album's photos. The rest (the plan's
 * places, legs, budget) the client already has.
 */
export interface TripStats {
  /** Null without an album, without access to the library, or when it could not be read. */
  photos: PhotoStats | null;
  /** Why the album could not be read (safe to show); null when it could or there is none. */
  photosError: string | null;
}

const snap = (degrees: number) => Math.round(degrees * HEAT_CELLS_PER_DEGREE) / HEAT_CELLS_PER_DEGREE;

/** Sums weighted points per grid cell and day, in a stable order. */
export function heatCells(points: HeatCell[]): HeatCell[] {
  const cells = new Map<string, HeatCell>();
  for (const point of points) {
    const lat = snap(point.lat);
    const lng = snap(point.lng);
    const key = `${point.date ?? ''}|${lat}|${lng}`;
    const cell = cells.get(key);
    if (cell) cell.weight += point.weight;
    else cells.set(key, { lat, lng, date: point.date, weight: point.weight });
  }
  return [...cells.values()]
    .map((cell) => ({ ...cell, weight: Math.round(cell.weight * 100) / 100 }))
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.lat - b.lat || a.lng - b.lng);
}

/** Every located photo counts once, on the day its camera recorded (as photo suggestions compare them). */
export function photoHeat(photos: PhotoAsset[]): HeatCell[] {
  return heatCells(
    photos.flatMap((photo) =>
      photo.lat !== null && photo.lng !== null
        ? [{ lat: photo.lat, lng: photo.lng, date: photo.takenAt?.slice(0, 10) ?? null, weight: 1 }]
        : [],
    ),
  );
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Hours planned at a place, when both times are set and the end comes after the start. */
export function plannedHours(item: Pick<Item, 'startTime' | 'endTime'>): number | null {
  if (!item.startTime || !item.endTime) return null;
  const span = minutes(item.endTime) - minutes(item.startTime);
  return span > 0 ? span / 60 : null;
}

/**
 * Heat from the plan, for trips without located photos: each place of a day weighs the hours planned
 * there (an hour when no time span is set). Lists hold ideas, not plans, and places hidden on the map
 * stay off the heatmap as well.
 */
export function placeHeat(sections: Section[]): HeatCell[] {
  return heatCells(
    sections.flatMap((section) =>
      section.type !== 'day'
        ? []
        : section.items.flatMap((item) =>
            item.place && !item.hiddenOnMap
              ? [{ lat: item.place.lat, lng: item.place.lng, date: section.date, weight: plannedHours(item) ?? 1 }]
              : [],
          ),
    ),
  );
}

/** An album's numbers and heat. */
export function photoStats(photos: PhotoAsset[]): PhotoStats {
  const byDate = new Map<string, number>();
  for (const photo of photos) {
    if (!photo.takenAt) continue;
    const date = photo.takenAt.slice(0, 10);
    byDate.set(date, (byDate.get(date) ?? 0) + 1);
  }
  return {
    heat: photoHeat(photos),
    total: photos.length,
    located: photos.filter((p) => p.lat !== null && p.lng !== null).length,
    byDate: [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count })),
  };
}

/** The heat to draw: one day's cells, or (date null) all cells, those of different days at one spot summed. */
export function heatForDay(cells: HeatCell[], date: string | null): { lat: number; lng: number; weight: number }[] {
  if (date !== null) return cells.filter((c) => c.date === date).map(({ lat, lng, weight }) => ({ lat, lng, weight }));
  return heatForDates(cells, null);
}

/**
 * The heat of several days (a stage), or (dates null) of all cells, undated ones included; cells of
 * different days at one spot are summed.
 */
export function heatForDates(cells: HeatCell[], dates: readonly string[] | null): { lat: number; lng: number; weight: number }[] {
  const wanted = dates && new Set(dates);
  const merged = new Map<string, { lat: number; lng: number; weight: number }>();
  for (const { lat, lng, weight, date } of cells) {
    if (wanted && (date === null || !wanted.has(date))) continue;
    const key = `${lat}|${lng}`;
    const cell = merged.get(key);
    if (cell) cell.weight += weight;
    else merged.set(key, { lat, lng, weight });
  }
  return [...merged.values()];
}
