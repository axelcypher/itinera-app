import { describe, expect, it } from 'vitest';
import { parseGpx } from './gpx';

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Ausflug</name></metadata>
  <trk>
    <name>Wanderung</name>
    <trkseg>
      <trkpt lat="35.000" lon="139.000"><ele>10</ele><time>2024-05-01T00:00:00Z</time></trkpt>
      <trkpt lat="35.001" lon="139.000"><time>2024-05-01T00:10:00Z</time></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="35.010" lon="139.000"/>
      <trkpt lat="35.011" lon="139.000"><time>2024-05-01T01:00:00Z</time></trkpt>
    </trkseg>
  </trk>
  <rte>
    <rtept lat="35.1" lon="139.1"/>
    <rtept lat="35.2" lon="139.1"/>
  </rte>
</gpx>`;

describe('parseGpx', () => {
  it('joins the segments of a track without counting the gaps between them', () => {
    const [track, route] = parseGpx(GPX, 'Asia/Tokyo');
    expect(track).toMatchObject({
      name: 'Wanderung',
      durationSeconds: 3600,
      startAt: '2024-05-01T09:00',
      endAt: '2024-05-01T10:00',
    });
    expect(track!.points).toHaveLength(4);
    // Two steps of about 111 m each, not the kilometre between the segments.
    expect(track!.distanceMeters).toBeGreaterThan(215);
    expect(track!.distanceMeters).toBeLessThan(230);
    expect(route).toMatchObject({ name: '', durationSeconds: null, startAt: null, endAt: null });
    expect(route!.distanceMeters).toBeGreaterThan(11_000);
  });

  it('keeps UTC without a zone', () => {
    expect(parseGpx(GPX)[0]!.startAt).toBe('2024-05-01T00:00');
  });

  it('reads a file with a namespace prefix', () => {
    const prefixed = `<g:gpx xmlns:g="http://www.topografix.com/GPX/1/0"><g:trk><g:trkseg>
      <g:trkpt lat="1" lon="2"/><g:trkpt lat="1.001" lon="2"/></g:trkseg></g:trk></g:gpx>`;
    expect(parseGpx(prefixed)[0]!.points).toEqual([
      { lat: 1, lng: 2 },
      { lat: 1.001, lng: 2 },
    ]);
  });

  it('throws when there is no way or no GPX', () => {
    expect(() => parseGpx('<gpx><wpt lat="1" lon="2"/></gpx>')).toThrow('Die GPX-Datei enthält keinen Weg');
    expect(() => parseGpx('<gpx><trk>')).toThrow('Keine gültige GPX-Datei');
    expect(() => parseGpx('<kml></kml>')).toThrow('Keine gültige GPX-Datei');
  });
});
