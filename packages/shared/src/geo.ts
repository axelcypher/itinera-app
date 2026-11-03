export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_M = 6_371_000;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLength(points: LatLng[], order: number[]): number {
  let total = 0;
  for (let i = 1; i < order.length; i++) {
    total += haversineMeters(points[order[i - 1]!]!, points[order[i]!]!);
  }
  return total;
}

export interface OptimizeOptions {
  /** Keep the first point in place (e.g. the hotel the day starts at). */
  fixStart?: boolean;
  /** Keep the last point in place. */
  fixEnd?: boolean;
}

/**
 * Orders points to shorten an open path through all of them: nearest neighbour as the
 * starting tour, then 2-opt until no reversal helps. Returns the visiting order as indices.
 * Good enough for the handful of stops of a travel day; it is not an exact TSP solver.
 */
export function optimizeOrder(points: LatLng[], options: OptimizeOptions = {}): number[] {
  const n = points.length;
  if (n <= 2) return points.map((_, i) => i);
  const { fixStart = false, fixEnd = false } = options;
  const dist = points.map((a) => points.map((b) => haversineMeters(a, b)));
  const d = (i: number, j: number) => dist[i]![j]!;

  const nearestNeighbour = (start: number): number[] => {
    const endIndex = fixEnd ? n - 1 : -1;
    const remaining = new Set(points.map((_, i) => i).filter((i) => i !== start && i !== endIndex));
    const tour = [start];
    while (remaining.size > 0) {
      const last = tour[tour.length - 1]!;
      let best = -1;
      for (const candidate of remaining) {
        if (best === -1 || d(last, candidate) < d(last, best)) best = candidate;
      }
      tour.push(best);
      remaining.delete(best);
    }
    if (fixEnd) tour.push(n - 1);
    return tour;
  };

  const starts = fixStart ? [0] : points.map((_, i) => i).filter((i) => !(fixEnd && i === n - 1));
  let tour = starts
    .map(nearestNeighbour)
    .reduce((best, candidate) => (pathLength(points, candidate) < pathLength(points, best) ? candidate : best));

  const first = fixStart ? 1 : 0;
  const last = fixEnd ? n - 2 : n - 1;
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = first; i < last; i++) {
      for (let k = i + 1; k <= last; k++) {
        const before = (i > 0 ? d(tour[i - 1]!, tour[i]!) : 0) + (k < n - 1 ? d(tour[k]!, tour[k + 1]!) : 0);
        const after = (i > 0 ? d(tour[i - 1]!, tour[k]!) : 0) + (k < n - 1 ? d(tour[i]!, tour[k + 1]!) : 0);
        if (after + 1e-6 < before) {
          tour = [...tour.slice(0, i), ...tour.slice(i, k + 1).reverse(), ...tour.slice(k + 1)];
          improved = true;
        }
      }
    }
  }
  return tour;
}

/** Decodes a Google encoded polyline (precision 5). */
export function decodePolyline(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    for (const axis of ['lat', 'lng'] as const) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        if (index >= encoded.length) return points;
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 'lat') lat += delta;
      else lng += delta;
    }
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

/** Encodes points as a Google encoded polyline (precision 5), the inverse of decodePolyline. */
export function encodePolyline(points: LatLng[]): string {
  let out = '';
  let lastLat = 0;
  let lastLng = 0;
  const encode = (delta: number) => {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 0x20) {
      out += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
      value >>= 5;
    }
    out += String.fromCharCode(value + 63);
  };
  for (const point of points) {
    const lat = Math.round(point.lat * 1e5);
    const lng = Math.round(point.lng * 1e5);
    encode(lat - lastLat);
    encode(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return out;
}

/** The length of a path through the points in their order, in metres. */
export function lineLength(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineMeters(points[i - 1]!, points[i]!);
  return total;
}
