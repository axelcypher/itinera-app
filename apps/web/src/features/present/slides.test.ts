import { describe, expect, it } from 'vitest';
import type { ItemPhoto } from '@itinera/shared';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { buildPresentation, stationStep } from './slides';

const photo = (itemId: string, n: number, takenAt: string | null, hidden = false): ItemPhoto => ({
  id: `photo-${itemId}-${n}`,
  itemId,
  assetId: `asset-${itemId}-${n}`,
  takenAt,
  hidden,
});

function build() {
  const ideas = section({ type: 'list', title: 'Ideen' });
  const cafe = item(ideas.id, { place: place('Café') });
  const unseen = item(ideas.id, { place: place('Nie besucht') });
  const elsewhere = item(ideas.id, { place: place('Später') });
  ideas.items = [cafe, unseen, elsewhere];
  // Days in the wrong order on purpose: the presentation follows the calendar.
  const day2 = section({ type: 'day', date: '2026-05-02', subtitle: 'Sintra' });
  const pena = item(day2.id, { place: place('Pena') });
  day2.items = [pena];
  const day1 = section({ type: 'day', date: '2026-05-01' });
  const castelo = item(day1.id, { place: place('Castelo'), startTime: '09:00' });
  const note = item(day1.id, { type: 'note', place: null, text: 'Mittag' });
  const siesta = item(day1.id, { place: place('Hotel'), lodgingId: 'hotel', startTime: '12:00' });
  const alfama = item(day1.id, { place: place('Alfama'), startTime: '14:00' });
  const empty = item(day1.id, { place: place('Ohne Fotos') });
  day1.items = [castelo, note, siesta, alfama, empty];
  const trip = makeTrip({
    startDate: '2026-05-01',
    endDate: '2026-05-02',
    sections: [ideas, day2, day1],
    photos: [
      photo(castelo.id, 1, '2026-05-01T09:10'),
      photo(castelo.id, 2, '2026-05-01T09:40'),
      photo(alfama.id, 1, '2026-05-01T14:30'),
      // The café was visited between the castle and Alfama.
      photo(cafe.id, 1, '2026-05-01T11:00'),
      photo(pena.id, 1, '2026-05-02T10:00'),
      photo(elsewhere.id, 1, '2026-06-01T10:00'),
    ],
  });
  return { trip, castelo, alfama, cafe, pena, empty };
}

describe('buildPresentation', () => {
  it('orders stations by day and time, slotting list places into the day their photos were taken', () => {
    const { trip } = build();
    const { stations, slides } = buildPresentation(trip, { withoutPhotos: false });
    expect(stations.map((s) => s.item.place.name)).toEqual(['Castelo', 'Café', 'Alfama', 'Pena', 'Später']);
    // Day places keep their map number (the note and the stop at the hotel do not count), list places have none.
    expect(stations.map((s) => s.number)).toEqual([1, null, 2, 1, null]);
    expect(slides.map((s) => s.kind)).toEqual([
      'title',
      'day',
      'station',
      'photo',
      'photo',
      'station',
      'photo',
      'station',
      'photo',
      'day',
      'station',
      'photo',
      'day',
      'station',
      'photo',
      'end',
    ]);
    const chapters = slides.filter((s) => s.kind === 'day');
    expect(chapters.map((c) => c.day?.date ?? null)).toEqual(['2026-05-01', '2026-05-02', null]);
  });

  it('shows day places without photos only on request; list places without photos never', () => {
    const { trip } = build();
    const names = buildPresentation(trip, { withoutPhotos: true }).stations.map((s) => s.item.place.name);
    expect(names).toEqual(['Castelo', 'Café', 'Alfama', 'Ohne Fotos', 'Pena', 'Später']);
    expect(names).not.toContain('Nie besucht');
  });

  it('skips hidden photos, and places whose photos are all hidden unless places without photos are shown', () => {
    const { trip, castelo, cafe, pena } = build();
    const hide = new Set([`photo-${castelo.id}-2`, `photo-${cafe.id}-1`, `photo-${pena.id}-1`]);
    const hidden = { ...trip, photos: trip.photos.map((p) => ({ ...p, hidden: hide.has(p.id) })) };
    const { stations, slides } = buildPresentation(hidden, { withoutPhotos: false });
    expect(stations.map((s) => s.item.place.name)).toEqual(['Castelo', 'Alfama', 'Später']);
    expect(stations[0]!.photos.map((p) => p.id)).toEqual([`photo-${castelo.id}-1`]);
    expect(slides.some((s) => [...hide].some((id) => s.key === `photo:${id}`))).toBe(false);
    // A day place whose photos are hidden is a place without photos; a list place drops out.
    const all = buildPresentation(hidden, { withoutPhotos: true }).stations.map((s) => s.item.place.name);
    expect(all).toEqual(['Castelo', 'Alfama', 'Ohne Fotos', 'Pena', 'Später']);
  });

  it('leaves out days that have nothing to show', () => {
    const { trip } = build();
    const { slides } = buildPresentation({ ...trip, photos: [] }, { withoutPhotos: false });
    expect(slides.map((s) => s.kind)).toEqual(['title', 'end']);
  });
});

describe('stationStep', () => {
  const { trip, castelo } = build();
  const { slides } = buildPresentation(trip, { withoutPhotos: false });
  const stationAt = (n: number) => slides.findIndex((s) => s.kind === 'station' && s.station === n);

  it('jumps over the photos to the next station, and to the end after the last one', () => {
    const castle = slides.findIndex((s) => s.key === `station:${castelo.id}`);
    expect(castle).toBe(2);
    expect(stationStep(slides, castle, 1)).toBe(stationAt(1));
    // From a photo of the castle as well.
    expect(stationStep(slides, castle + 1, 1)).toBe(stationAt(1));
    // From the title and from a day page: the next station, skipping the chapter page.
    expect(stationStep(slides, 0, 1)).toBe(castle);
    expect(stationStep(slides, stationAt(3) - 1, 1)).toBe(stationAt(3));
    expect(stationStep(slides, stationAt(4), 1)).toBe(slides.length - 1);
  });

  it('goes back to the start of the current station first, then to the one before', () => {
    expect(stationStep(slides, stationAt(1) + 1, -1)).toBe(stationAt(1));
    expect(stationStep(slides, stationAt(1), -1)).toBe(stationAt(0));
    expect(stationStep(slides, stationAt(0), -1)).toBe(0);
    expect(stationStep(slides, slides.length - 1, -1)).toBe(stationAt(4));
  });
});
