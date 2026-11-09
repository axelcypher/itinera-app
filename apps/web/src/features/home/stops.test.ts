import { describe, expect, it } from 'vitest';
import type { TripSummary } from '@itinera/shared';
import { trip as makeTrip } from '../../test/fixtures';
import { gapDays, gapWeight, relativeDay, timelineStops, todayIndex, tripDistance, type TimelineStop } from './stops';

const TODAY = '2026-11-09';
const summary = (title: string, startDate: string, endDate: string): TripSummary => ({
  ...makeTrip({ title, startDate, endDate }),
  placeCount: 0,
});
const names = (stops: TimelineStop[]) =>
  stops.map((s) =>
    s.kind === 'trip' ? s.trip.title : s.kind === 'today' ? 'heute' : `${s.side} +${s.count}${s.open ? ' offen' : ''}`,
  );

const trips = [
  summary('Japan', '2026-03-01', '2026-03-20'),
  summary('Lissabon', '2025-05-01', '2025-05-05'),
  summary('Rom', '2026-12-01', '2026-12-04'),
  summary('Norwegen', '2027-06-10', '2027-06-24'),
  summary('Wien', '2026-11-20', '2026-11-22'),
  summary('Island', '2027-08-01', '2027-08-10'),
  summary('Berlin', '2026-09-01', '2026-09-03'),
];

describe('timeline stops', () => {
  it('shows the last past trip, today, and the next three; the rest waits behind a fold at each end', () => {
    const stops = timelineStops(trips, TODAY, { past: false, coming: false });
    expect(names(stops)).toEqual(['past +2', 'Berlin', 'heute', 'Wien', 'Rom', 'Norwegen', 'coming +1']);
    expect(todayIndex(stops)).toBe(2);
  });

  it('unfolds each end by itself, keeping the fold to close it again', () => {
    expect(names(timelineStops(trips, TODAY, { past: true, coming: false }))).toEqual([
      'past +2 offen',
      'Lissabon',
      'Japan',
      'Berlin',
      'heute',
      'Wien',
      'Rom',
      'Norwegen',
      'coming +1',
    ]);
    expect(names(timelineStops(trips, TODAY, { past: false, coming: true })).slice(-3)).toEqual([
      'Norwegen',
      'Island',
      'coming +1 offen',
    ]);
  });

  it('puts today on a trip that is on right now, counting it to neither end', () => {
    const stops = timelineStops([...trips, summary('Paris', '2026-11-07', '2026-11-12')], TODAY, { past: false, coming: false });
    expect(names(stops)).toEqual(['past +2', 'Berlin', 'Paris', 'Wien', 'Rom', 'Norwegen', 'coming +1']);
    expect(todayIndex(stops)).toBe(2);
    expect(stops[2]).toMatchObject({ kind: 'trip', when: 'current' });
  });

  it('shows the past trip that ended last, even if another began after it', () => {
    const nested = [summary('Weltreise', '2026-01-01', '2026-10-01'), summary('Abstecher Rom', '2026-03-01', '2026-03-05')];
    expect(names(timelineStops(nested, TODAY, { past: false, coming: false }))).toEqual(['past +1', 'Weltreise', 'heute']);
  });

  it('puts the marker on the first of two trips on at once', () => {
    const both = [summary('Paris', '2026-11-07', '2026-11-12'), summary('Lyon', '2026-11-08', '2026-11-10')];
    const stops = timelineStops(both, TODAY, { past: false, coming: false });
    expect(names(stops)).toEqual(['Paris', 'Lyon']);
    expect(todayIndex(stops)).toBe(0);
  });

  it('needs no fold where nothing is hidden, and has today even without trips on either side', () => {
    expect(names(timelineStops([summary('Wien', '2026-11-20', '2026-11-22')], TODAY, { past: false, coming: false }))).toEqual([
      'heute',
      'Wien',
    ]);
    expect(names(timelineStops([summary('Berlin', '2026-09-01', '2026-09-03')], TODAY, { past: false, coming: false }))).toEqual([
      'Berlin',
      'heute',
    ]);
  });
});

describe('gap days', () => {
  it('counts from the end of one stop to the start of the next, today included, and nothing at a fold', () => {
    const stops = timelineStops(trips, TODAY, { past: false, coming: false });
    // fold, Berlin (to 3 Sep.), today (9 Nov.), Wien (from 20 Nov.), Rom (1–4 Dec.), Norwegen (from 10 June), fold
    expect(gapDays(stops)).toEqual([0, 0, 67, 11, 9, 188, 0]);
  });

  it('counts no days between trips that overlap', () => {
    const both = [summary('Paris', '2026-11-07', '2026-11-12'), summary('Lyon', '2026-11-08', '2026-11-10')];
    expect(gapDays(timelineStops(both, TODAY, { past: false, coming: false }))).toEqual([0, 0]);
  });
});

describe('gap weight', () => {
  it('grows with the days between two stops on a log scale, up to a year', () => {
    expect(gapWeight(0)).toBe(0);
    expect(gapWeight(-3)).toBe(0);
    const [week, month, quarter, half] = [7, 30, 91, 182].map(gapWeight);
    expect(week! < month! && month! < quarter! && quarter! < half! && half! < 1).toBe(true);
    // A month is not lost next to a year, as it would be on a straight scale.
    expect(month).toBeGreaterThan(0.35);
    expect(gapWeight(365)).toBe(1);
    expect(gapWeight(3000)).toBe(1);
  });
});

describe('distance from today', () => {
  it('says when a trip starts, how long it is over, or which day it is on', () => {
    expect(tripDistance(summary('Wien', '2026-11-20', '2026-11-22'), TODAY)).toBe('in 11 Tagen');
    expect(tripDistance(summary('Berlin', '2026-09-01', '2026-09-03'), TODAY)).toBe('vor 2 Monaten');
    expect(tripDistance(summary('Paris', '2026-11-07', '2026-11-12'), TODAY)).toBe('läuft · Tag 3 von 6');
    expect(tripDistance(summary('Lissabon', '2025-05-01', '2025-05-05'), TODAY)).toBe('vor 1 Jahr');
  });

  it('names the days next to today', () => {
    expect(relativeDay('2026-11-09', TODAY)).toBe('heute');
    expect(relativeDay('2026-11-10', TODAY)).toBe('morgen');
    expect(relativeDay('2026-11-08', TODAY)).toBe('gestern');
    expect(relativeDay('2026-11-12', TODAY)).toBe('in 3 Tagen');
  });
});
