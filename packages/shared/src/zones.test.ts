import { describe, expect, it } from 'vitest';
import { reservationDetailLines } from './rules';
import { endsBeforeStart, reservationZones, zonedDate, zonedToUtc } from './zones';

describe('reservation zones', () => {
  it('fall back to the given zone, and one known zone serves both ends', () => {
    expect(reservationZones({}, 'Europe/Lisbon')).toEqual({ start: 'Europe/Lisbon', end: 'Europe/Lisbon' });
    expect(reservationZones({ startZone: 'europe/berlin' }, 'Europe/Lisbon')).toEqual({
      start: 'Europe/Berlin',
      end: 'Europe/Lisbon',
    });
    expect(reservationZones({ endZone: 'Asia/Tokyo' }, null)).toEqual({ start: 'Asia/Tokyo', end: 'Asia/Tokyo' });
    expect(reservationZones({ startZone: 'Mars/Olympus' }, null)).toEqual({ start: null, end: null });
  });

  it('compare real instants across zones', () => {
    const west = { start: 'Asia/Tokyo', end: 'Pacific/Honolulu' };
    expect(endsBeforeStart('2026-05-02T19:00', '2026-05-02T07:30', west)).toBe(false);
    expect(endsBeforeStart('2026-05-02T19:00', '2026-05-02T07:30', { start: west.end, end: west.start })).toBe(true);
    expect(endsBeforeStart('2026-05-02T19:00', '2026-05-02T07:30', { start: null, end: null })).toBe(true);
    expect(endsBeforeStart('2026-05-02T19:00', null, west)).toBe(false);
  });

  it('handle a whole day skipped by a zone (Samoa, December 2011)', () => {
    expect(zonedToUtc('2011-12-31', '12:00', 'Pacific/Apia').toISOString()).toBe('2011-12-30T22:00:00.000Z');
  });

  it('give the local date at an instant', () => {
    const instant = new Date('2026-10-29T15:30:00Z');
    expect(zonedDate(instant, 'Asia/Tokyo')).toBe('2026-10-30');
    expect(zonedDate(instant, 'Europe/Lisbon')).toBe('2026-10-29');
    expect(zonedDate(new Date('2026-01-01T09:00:00Z'), 'Pacific/Honolulu')).toBe('2025-12-31');
  });
});

describe('reservation detail lines', () => {
  it('label fields as in their form and leave out zones and title fields', () => {
    expect(
      reservationDetailLines({ type: 'flight', details: { flightNumber: 'TP 571', seat: '12A', startZone: 'Europe/Berlin' } }),
    ).toEqual(['Sitzplatz: 12A']);
    expect(reservationDetailLines({ type: 'restaurant', details: { guests: '4' } })).toEqual(['Personen: 4']);
    expect(reservationDetailLines({ type: 'transport', details: { seat: 'Wagen 5', extra: ' x ' } })).toEqual([
      'Platz / Wagen: Wagen 5',
      'extra: x',
    ]);
  });
});
