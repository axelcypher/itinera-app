import { describe, expect, it } from 'vitest';
import { decodePolyline, encodePolyline, haversineMeters, lineLength, optimizeOrder, pathLength } from './geo';

describe('haversineMeters', () => {
  it('measures Lisbon to Porto as roughly 274 km', () => {
    const km = haversineMeters({ lat: 38.7223, lng: -9.1393 }, { lat: 41.1579, lng: -8.6291 }) / 1000;
    expect(km).toBeGreaterThan(270);
    expect(km).toBeLessThan(280);
  });

  it('is zero for identical points', () => {
    expect(haversineMeters({ lat: 1, lng: 2 }, { lat: 1, lng: 2 })).toBe(0);
  });
});

describe('optimizeOrder', () => {
  // Points on a line, given shuffled: the best open path walks them in sequence.
  const line = [0, 4, 1, 3, 2].map((x) => ({ lat: 0, lng: x * 0.01 }));

  it('returns trivial orders unchanged', () => {
    expect(optimizeOrder([])).toEqual([]);
    expect(optimizeOrder(line.slice(0, 2))).toEqual([0, 1]);
  });

  it('finds the straight walk along a line', () => {
    const order = optimizeOrder(line);
    const lngs = order.map((i) => line[i]!.lng);
    const sorted = [...lngs].sort((a, b) => a - b);
    expect(lngs.join() === sorted.join() || lngs.join() === [...sorted].reverse().join()).toBe(true);
  });

  it('keeps fixed start and end in place', () => {
    const order = optimizeOrder(line, { fixStart: true, fixEnd: true });
    expect(order[0]).toBe(0);
    expect(order[order.length - 1]).toBe(line.length - 1);
    expect([...order].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('never makes the path longer than the given order', () => {
    const points = Array.from({ length: 9 }, (_, i) => ({ lat: Math.sin(i * 7) * 0.05, lng: Math.cos(i * 3) * 0.05 }));
    const identity = points.map((_, i) => i);
    const order = optimizeOrder(points, { fixStart: true });
    expect(order[0]).toBe(0);
    expect(pathLength(points, order)).toBeLessThanOrEqual(pathLength(points, identity));
  });
});

describe('decodePolyline', () => {
  it('decodes the example from the Google documentation', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ]);
  });

  it('stops cleanly on truncated input', () => {
    expect(decodePolyline('_p~iF')).toEqual([]);
  });
});

describe('encodePolyline', () => {
  it('encodes the example from the Google documentation and round-trips', () => {
    const points = [
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ];
    expect(encodePolyline(points)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodePolyline(encodePolyline(points))).toEqual(points);
    expect(encodePolyline([])).toBe('');
  });

  it('measures a path along its points', () => {
    const a = { lat: 38.7, lng: -9.1 };
    const b = { lat: 38.71, lng: -9.1 };
    expect(lineLength([a, b, a])).toBeCloseTo(2 * haversineMeters(a, b), 6);
    expect(lineLength([a])).toBe(0);
  });
});
