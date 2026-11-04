import { describe, expect, it } from 'vitest';
import { countsAsPlace, firstLine, isTransit, markedName, stayEnd, stayLabel } from './rules';

describe('place kinds', () => {
  const times = { startTime: '10:00', endTime: '11:30' };

  it('gives a transit station no stay, keeping its stored end out of sight', () => {
    expect(isTransit({ placeKind: 'transit' })).toBe(true);
    expect(isTransit({ placeKind: 'highlight' })).toBe(false);
    expect(isTransit('transit')).toBe(true);
    expect(stayEnd({ placeKind: 'transit', ...times })).toBeNull();
    expect(stayEnd({ placeKind: 'highlight', ...times })).toBe('11:30');
  });

  it('labels the planned time: a span, an open end, or the bare time of a transit station', () => {
    expect(stayLabel({ placeKind: 'normal', ...times })).toBe('10:00–11:30');
    expect(stayLabel({ placeKind: 'normal', startTime: '10:00', endTime: null })).toBe('ab 10:00');
    expect(stayLabel({ placeKind: 'transit', ...times })).toBe('10:00');
    expect(stayLabel({ placeKind: 'normal', startTime: null, endTime: '11:30' })).toBeNull();
    // The printout says no "ab".
    expect(stayLabel({ placeKind: 'normal', startTime: '10:00', endTime: null }, '')).toBe('10:00');
  });

  it('counts only places that are no transit stations, and stars the highlights', () => {
    const place = { name: 'Kiyomizu-dera', lat: 0, lng: 0 } as never;
    expect(countsAsPlace({ placeKind: 'normal', place })).toBe(true);
    expect(countsAsPlace({ placeKind: 'transit', place })).toBe(false);
    expect(countsAsPlace({ placeKind: 'normal', place: null })).toBe(false);
    expect(markedName('Kiyomizu-dera', 'highlight')).toBe('★ Kiyomizu-dera');
    expect(markedName('Shin-Osaka', 'transit')).toBe('Shin-Osaka');
  });

  it('takes the first line of a note, whatever its line breaks', () => {
    expect(firstLine('  Gleis 22\r\nShinkansen nach Tokio')).toBe('Gleis 22');
    expect(firstLine('Gleis 22')).toBe('Gleis 22');
    expect(firstLine('   ')).toBe('');
  });
});
