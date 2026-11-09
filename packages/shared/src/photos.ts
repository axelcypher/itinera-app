import { haversineMeters } from './geo';
import { isStation } from './rules';
import type { Item, ItemPhoto, PhotoAsset, Section } from './types';

/** A photo taken this close to a place planned for that day belongs to it. */
export const SAME_DAY_RADIUS_M = 1500;
/** Otherwise (another day, a list without dates) only a photo taken right at the place. */
export const ANY_DAY_RADIUS_M = 250;

/** The photos the presentation and the public link show: all but the hidden ones (the link's have no flag). */
export const shownPhotos = <T extends Partial<Pick<ItemPhoto, 'hidden'>>>(photos: T[]): T[] => photos.filter((p) => !p.hidden);

/** A place of the plan photos can be assigned to. */
export interface PhotoTarget {
  item: Item & { place: NonNullable<Item['place']> };
  section: Section;
}

/** The places of a plan in plan order: days and lists, each in its own order (a stop at the lodging shows no photos). */
export function photoTargets(sections: Section[]): PhotoTarget[] {
  return sections.flatMap((section) => section.items.filter(isStation).map((item) => ({ item, section })));
}

function nearest(targets: PhotoTarget[], photo: { lat: number; lng: number }, radius: number): PhotoTarget | null {
  let best: PhotoTarget | null = null;
  let bestDistance = Infinity;
  for (const target of targets) {
    const distance = haversineMeters(photo, target.item.place);
    // Ties go to the earlier place in the plan (the same place planned twice).
    if (distance <= radius && distance < bestDistance) {
      best = target;
      bestDistance = distance;
    }
  }
  return best;
}

/** The place whose planned time the photo was taken in: the last one started by then, unless it was already over. */
function byTime(dayTargets: PhotoTarget[], time: string): PhotoTarget | null {
  const started = dayTargets
    .filter((t) => t.item.startTime !== null && t.item.startTime <= time)
    .sort((a, b) => a.item.startTime!.localeCompare(b.item.startTime!));
  const current = started[started.length - 1];
  if (!current || (current.item.endTime !== null && current.item.endTime < time)) return null;
  return current;
}

/**
 * A place for each photo, or null where there is no good guess:
 * - with a location: the nearest place planned for the day it was taken (within 1.5 km), else the
 *   nearest place anywhere in the plan it was taken right at (250 m);
 * - without one: the place of that day whose planned time it was taken in.
 * Photos are compared in the local time the camera recorded, like the plan's own times.
 */
export function suggestPhotoPlaces(sections: Section[], photos: PhotoAsset[]): Map<string, string | null> {
  const targets = photoTargets(sections);
  const byDate = new Map<string, PhotoTarget[]>();
  for (const target of targets) {
    if (target.section.type !== 'day' || !target.section.date) continue;
    byDate.set(target.section.date, [...(byDate.get(target.section.date) ?? []), target]);
  }
  const result = new Map<string, string | null>();
  for (const photo of photos) {
    const dayTargets = (photo.takenAt && byDate.get(photo.takenAt.slice(0, 10))) || [];
    let match: PhotoTarget | null = null;
    if (photo.lat !== null && photo.lng !== null) {
      const at = { lat: photo.lat, lng: photo.lng };
      match = nearest(dayTargets, at, SAME_DAY_RADIUS_M) ?? nearest(targets, at, ANY_DAY_RADIUS_M);
    } else if (photo.takenAt) {
      match = byTime(dayTargets, photo.takenAt.slice(11, 16));
    }
    result.set(photo.id, match?.item.id ?? null);
  }
  return result;
}
