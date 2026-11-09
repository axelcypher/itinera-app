import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, eachDate, isIsoDate, tripLength } from './dates';
import { createTripSchema, updateTripSchema } from './schemas';

describe('dates', () => {
  it('validates real calendar dates only', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isIsoDate('2026-2-1')).toBe(false);
  });

  it('crosses month and DST boundaries without drifting', () => {
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(eachDate('2026-10-24', '2026-10-27')).toEqual(['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27']);
  });

  it('counts both ends of a range', () => {
    expect(tripLength('2026-05-01', '2026-05-01')).toBe(1);
    expect(tripLength('2026-05-01', '2026-05-07')).toBe(7);
  });
});

describe('trip date validation', () => {
  const base = { destinationPlaceId: 'ChIJO_PkYRozGQ0R0DaQ5L3rAAQ', startDate: '2026-05-01' };

  it('rejects an end before the start', () => {
    expect(createTripSchema.safeParse({ ...base, endDate: '2026-04-30' }).success).toBe(false);
  });

  it('rejects trips longer than the limit', () => {
    expect(createTripSchema.safeParse({ ...base, endDate: '2026-12-01' }).success).toBe(false);
  });

  it('reports a malformed date instead of throwing', () => {
    expect(createTripSchema.safeParse({ ...base, endDate: '2026-13-01' }).success).toBe(false);
  });

  it('requires both dates when changing the range', () => {
    expect(updateTripSchema.safeParse({ startDate: '2026-05-01' }).success).toBe(false);
    expect(updateTripSchema.safeParse({ title: 'Neu' }).success).toBe(true);
  });
});

describe('daysBetween', () => {
  it('counts the days from one date to another, backwards negative', () => {
    expect(daysBetween('2026-11-09', '2026-11-09')).toBe(0);
    expect(daysBetween('2026-11-09', '2026-11-20')).toBe(11);
    expect(daysBetween('2026-11-09', '2026-11-08')).toBe(-1);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
  });
});
