import { describe, expect, it } from 'vitest';
import { columnIndex, isoOffsetMinutes, localInZone, moveKind, parseCsv, simplifyPath } from './common';

describe('parseCsv', () => {
  it('reads quoted fields with commas, quotes and line breaks', () => {
    expect(parseCsv('a,"b, ""c""\nd",e\r\n\r\n1,2,')).toEqual([
      ['a', 'b, "c"\nd', 'e'],
      ['1', '2', ''],
    ]);
  });
});

describe('columnIndex', () => {
  it('prefers an exact name over a namespaced one', () => {
    expect(columnIndex(['com.samsung.health.sleep.start_time', 'start_time'], ['start_time'])).toBe(1);
    expect(columnIndex([' Com.Samsung.Health.Sleep.START_TIME '], ['start_time'])).toBe(0);
    expect(columnIndex(['x'], ['start_time'])).toBe(-1);
  });
});

describe('times', () => {
  it('converts to a zone across a change to summer time', () => {
    expect(localInZone(Date.parse('2024-03-31T00:30:00Z'), 'Europe/Berlin')).toBe('2024-03-31T01:30');
    expect(localInZone(Date.parse('2024-03-31T01:30:00Z'), 'Europe/Berlin')).toBe('2024-03-31T03:30');
    expect(localInZone(Date.parse('2024-03-31T01:30:00Z'), 'Not/AZone')).toBe('2024-03-31T01:30');
  });

  it('reads the offset an ISO time states', () => {
    expect(isoOffsetMinutes('2024-05-01T08:12:00.000+09:00')).toBe(540);
    expect(isoOffsetMinutes('2024-05-01T08:12:00-0530')).toBe(-330);
    expect(isoOffsetMinutes('2024-05-01T08:12:00Z')).toBeNull();
    expect(isoOffsetMinutes('2024-05-01')).toBeNull();
  });
});

describe('simplifyPath', () => {
  it('drops repeats and samples long lines evenly, keeping both ends', () => {
    expect(
      simplifyPath([
        { lat: 1, lng: 1 },
        { lat: 1.000001, lng: 1 },
        { lat: 2, lng: 2 },
      ]),
    ).toEqual([
      { lat: 1, lng: 1 },
      { lat: 2, lng: 2 },
    ]);
    const line = Array.from({ length: 2000 }, (_, i) => ({ lat: i / 1000, lng: 0 }));
    const simple = simplifyPath(line);
    expect(simple).toHaveLength(500);
    expect(simple[0]).toEqual(line[0]);
    expect(simple[499]).toEqual(line[1999]);
  });
});

describe('moveKind', () => {
  it('maps Google activity types, iOS spelling included', () => {
    expect(moveKind('IN_PASSENGER_VEHICLE')).toBe('car');
    expect(moveKind('in passenger vehicle')).toBe('car');
    expect(moveKind('IN_TRAM')).toBe('tram');
    expect(moveKind('BOATING')).toBe('ferry');
    expect(moveKind('FLYING')).toBe('flight');
    expect(moveKind('SKIING')).toBe('other');
    expect(moveKind(undefined)).toBe('other');
  });
});
