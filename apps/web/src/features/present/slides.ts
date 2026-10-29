import {
  photoTargets,
  shownPhotos,
  type PhotoTarget,
  type PresentedPhoto,
  type PresentedTrip,
  type Section,
} from '@itinera/shared';
import { dayIndex, sectionColor } from '../../lib/sections';

/** A place of the trip as the presentation shows it: an overview page, then its own photos. */
export interface Station extends PhotoTarget {
  /** The day the station is shown in; for a list place, the day its photos were taken. */
  day: Section | null;
  color: string;
  /** Its number on the day's map markers; null for list places. */
  number: number | null;
  photos: PresentedPhoto[];
}

export type Slide =
  | { kind: 'title'; key: 'title' }
  | { kind: 'day'; key: string; day: Section | null; stations: number[] }
  | { kind: 'station'; key: string; station: number }
  | { kind: 'photo'; key: string; station: number; photo: number }
  | { kind: 'end'; key: 'end' };

export interface Presentation {
  stations: Station[];
  slides: Slide[];
}

/** When a station happened, as far as the plan or its photos tell ("HH:mm"); null when unknown. */
const timeOf = (station: Pick<Station, 'item' | 'photos'>) =>
  station.item.startTime ?? station.photos[0]?.takenAt?.slice(11, 16) ?? null;

/**
 * The trip in the order it happened: the days by date, each with its places in plan order. Places
 * from lists join the day their first photo was taken, before the first place that started later;
 * list places with photos from outside the trip's days come last. List places without photos stay
 * out, as do day places without photos unless `withoutPhotos` is set. Hidden photos do not count.
 */
export function buildPresentation(trip: PresentedTrip, { withoutPhotos }: { withoutPhotos: boolean }): Presentation {
  const photosByItem = new Map<string, PresentedPhoto[]>();
  for (const photo of shownPhotos(trip.photos))
    photosByItem.set(photo.itemId, [...(photosByItem.get(photo.itemId) ?? []), photo]);

  const days = trip.sections.filter((s) => s.type === 'day' && s.date).sort((a, b) => a.date!.localeCompare(b.date!));
  const byDay = new Map<string, Station[]>(days.map((d) => [d.id, []]));
  const later: Station[] = [];
  const listStations: Station[] = [];

  for (const target of photoTargets(trip.sections)) {
    const photos = photosByItem.get(target.item.id) ?? [];
    if (target.section.type === 'day') {
      if (!target.section.date || (!withoutPhotos && photos.length === 0)) continue;
      const places = target.section.items.filter((i) => i.place);
      byDay.get(target.section.id)!.push({
        ...target,
        day: target.section,
        color: sectionColor(trip, target.section),
        number: places.indexOf(target.item) + 1,
        photos,
      });
    } else if (photos.length > 0) {
      listStations.push({ ...target, day: null, color: sectionColor(trip, target.section), number: null, photos });
    }
  }

  // Oldest photos first, so two list places of the same day keep their own order.
  listStations.sort((a, b) => (a.photos[0]!.takenAt ?? '').localeCompare(b.photos[0]!.takenAt ?? ''));
  for (const station of listStations) {
    const date = station.photos[0]!.takenAt?.slice(0, 10);
    const day = days.find((d) => d.date === date);
    if (!day) {
      later.push(station);
      continue;
    }
    const list = byDay.get(day.id)!;
    const time = timeOf(station);
    const before = time === null ? -1 : list.findIndex((s) => (timeOf(s) ?? '') > time);
    list.splice(before === -1 ? list.length : before, 0, { ...station, day });
  }

  const stations: Station[] = [];
  const slides: Slide[] = [{ kind: 'title', key: 'title' }];
  const addChapter = (day: Section | null, own: Station[]) => {
    if (own.length === 0) return;
    const first = stations.length;
    stations.push(...own);
    slides.push({ kind: 'day', key: `day:${day?.id ?? 'later'}`, day, stations: own.map((_, i) => first + i) });
    own.forEach((station, i) => {
      const index = first + i;
      slides.push({ kind: 'station', key: `station:${station.item.id}`, station: index });
      station.photos.forEach((photo, p) => slides.push({ kind: 'photo', key: `photo:${photo.id}`, station: index, photo: p }));
    });
  };
  for (const day of days) addChapter(day, byDay.get(day.id)!);
  addChapter(null, later);
  slides.push({ kind: 'end', key: 'end' });
  return { stations, slides };
}

export const dayNumber = (trip: PresentedTrip, day: Section | null) => (day ? dayIndex(trip, day) + 1 : null);

/** "Tag 2" for a day chapter; the chapter of list places from outside the trip's days has no number. */
export const chapterLabel = (trip: PresentedTrip, day: Section | null) => {
  const n = dayNumber(trip, day);
  return n ? `Tag ${n}` : 'Weitere Orte';
};

/** The slide of the station after (or before) the current one; the end (or title) when there is none. */
export function stationStep(slides: Slide[], index: number, direction: 1 | -1): number {
  const current = slides[index];
  const station = current && 'station' in current ? current.station : null;
  if (direction === 1) {
    const next = slides.findIndex((s, i) => i > index && s.kind === 'station' && s.station !== station);
    return next === -1 ? slides.length - 1 : next;
  }
  // Back first goes to the start of the current station, like "previous track" in a player.
  if (current?.kind === 'photo') return slides.findIndex((s) => s.kind === 'station' && s.station === station);
  for (let i = index - 1; i >= 0; i--) {
    const slide = slides[i]!;
    if (slide.kind === 'station' && slide.station !== station) return i;
  }
  return 0;
}
