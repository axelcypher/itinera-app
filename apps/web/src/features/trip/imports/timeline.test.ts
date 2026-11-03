import { decodePolyline } from '@itinera/shared';
import { describe, expect, it } from 'vitest';
import { isTimelineCandidate, parseTimeline, readTimeline } from './timeline';

// The phone's export: lines are segments of their own whose windows do not match the activities.
const PHONE_TIMELINE = JSON.stringify({
  semanticSegments: [
    {
      startTime: '2024-04-30T20:00:00.000+09:00',
      endTime: '2024-05-01T08:00:00.000+09:00',
      startTimeTimezoneUtcOffsetMinutes: 540,
      endTimeTimezoneUtcOffsetMinutes: 540,
      visit: {
        hierarchyLevel: 0,
        probability: 0.9,
        topCandidate: {
          placeId: 'ChIJhotel',
          semanticType: 'UNKNOWN',
          probability: 0.8,
          placeLocation: { latLng: '35.6812°, 139.7671°' },
        },
      },
    },
    {
      startTime: '2024-04-30T20:00:00.000+09:00',
      endTime: '2024-05-01T08:00:00.000+09:00',
      visit: {
        hierarchyLevel: 1,
        topCandidate: { placeId: 'ChIJdistrict', semanticType: 'UNKNOWN', placeLocation: { latLng: '35.68°, 139.76°' } },
      },
    },
    {
      startTime: '2024-05-01T07:00:00.000+09:00',
      endTime: '2024-05-01T08:15:00.000+09:00',
      timelinePath: [
        { point: '35.6700°, 139.7500°', time: '2024-05-01T07:30:00.000+09:00' },
        { point: '35.6820°, 139.7600°', time: '2024-05-01T08:05:00.000+09:00' },
        { point: '35.6840°, 139.7400°', time: '2024-05-01T08:10:00.000+09:00' },
      ],
    },
    {
      startTime: '2024-05-01T08:00:00.000+09:00',
      endTime: '2024-05-01T08:30:00.000+09:00',
      startTimeTimezoneUtcOffsetMinutes: 540,
      endTimeTimezoneUtcOffsetMinutes: 540,
      activity: {
        start: { latLng: '35.6812°, 139.7671°' },
        end: { latLng: '35.6895°, 139.7005°' },
        distanceMeters: 6500.4,
        probability: 0.95,
        topCandidate: { type: 'IN_SUBWAY', probability: 0.7 },
      },
    },
    {
      startTime: '2024-05-01T08:15:00.000+09:00',
      endTime: '2024-05-01T09:30:00.000+09:00',
      timelinePath: [
        { point: '35.6870°, 139.7200°', time: '2024-05-01T08:20:00.000+09:00' },
        { point: '35.6900°, 139.6990°', time: '2024-05-01T08:40:00.000+09:00' },
        { point: '35.6900°, 139.6990°', time: '2024-05-01T08:45:00.000+09:00' },
        { point: '35.6920°, 139.6980°', time: '2024-05-01T08:50:00.000+09:00' },
      ],
    },
    {
      startTime: '2024-05-01T08:30:00.000+09:00',
      endTime: '2024-05-01T09:00:00.000+09:00',
      activity: {
        start: { latLng: '35.6895°, 139.7005°' },
        end: { latLng: '35.6930°, 139.6970°' },
        topCandidate: { type: 'WALKING' },
      },
    },
    {
      startTime: '2024-05-01T09:00:00.000+09:00',
      endTime: '2024-05-01T09:03:00.000+09:00',
      visit: { hierarchyLevel: 0, topCandidate: { placeId: 'ChIJshort', placeLocation: { latLng: '35.69°, 139.69°' } } },
    },
    {
      // UTC with the offset alongside.
      startTime: '2024-05-01T00:05:00.000Z',
      endTime: '2024-05-01T18:00:00.000+09:00',
      startTimeTimezoneUtcOffsetMinutes: 540,
      visit: {
        hierarchyLevel: 0,
        topCandidate: { placeId: 'ChIJwork', semanticType: 'INFERRED_WORK', placeLocation: { latLng: '35.6930°, 139.6970°' } },
      },
    },
    {
      // 30 m without a line: noise.
      startTime: '2024-05-01T18:00:00.000+09:00',
      endTime: '2024-05-01T18:02:00.000+09:00',
      activity: {
        start: { latLng: '35.6930°, 139.6970°' },
        end: { latLng: '35.6932°, 139.6972°' },
        distanceMeters: 30,
        topCandidate: { type: 'WALKING' },
      },
    },
  ],
  rawSignals: [],
  userLocationProfile: { frequentPlaces: [] },
});

// The older Takeout month file: UTC only.
const TAKEOUT_MONTH = JSON.stringify({
  timelineObjects: [
    {
      activitySegment: {
        startLocation: { latitudeE7: 356812000, longitudeE7: 1397671000 },
        endLocation: { latitudeE7: 356895000, longitudeE7: 1397005000 },
        duration: { startTimestamp: '2024-04-30T23:00:00.000Z', endTimestamp: '2024-04-30T23:30:00Z' },
        distance: 6400,
        activityType: 'IN_TRAIN',
        confidence: 'HIGH',
        waypointPath: { waypoints: [{ latE7: 356850000, lngE7: 1397300000 }], source: 'INFERRED' },
        simplifiedRawPath: { points: [{ latE7: 356000000, lngE7: 1390000000, timestamp: '2024-04-30T23:10:00Z' }] },
      },
    },
    {
      placeVisit: {
        location: {
          latitudeE7: 356763000,
          longitudeE7: 1396993000,
          placeId: 'ChIJmeiji',
          address: '1-1 Yoyogikamizonocho, Shibuya City, Tokyo',
          name: 'Meiji-Schrein',
        },
        duration: { startTimestampMs: '1714519800000', endTimestampMs: '1714525200000' },
        placeConfidence: 'HIGH_CONFIDENCE',
      },
    },
    {
      activitySegment: {
        startLocation: { latitudeE7: 356763000, longitudeE7: 1396993000 },
        endLocation: { latitudeE7: 356800000, longitudeE7: 1397000000 },
        duration: { startTimestamp: '2024-05-01T01:00:00Z', endTimestamp: '2024-05-01T01:10:00Z' },
        activityType: 'UNKNOWN_ACTIVITY_TYPE',
        simplifiedRawPath: { points: [{ latE7: 356780000, lngE7: 1396995000, timestamp: '2024-05-01T01:05:00Z' }] },
      },
    },
  ],
});

describe('parseTimeline (phone export)', () => {
  const result = parseTimeline(PHONE_TIMELINE, null)!;

  it('gives each activity the path points inside its time, between its ends', () => {
    expect(result.tracks).toHaveLength(2);
    const [subway, walk] = result.tracks;
    expect(subway).toMatchObject({
      date: '2024-05-01',
      kind: 'subway',
      distanceMeters: 6500,
      durationSeconds: 1800,
      startAt: '2024-05-01T08:00',
      endAt: '2024-05-01T08:30',
    });
    expect(decodePolyline(subway!.polyline)).toEqual([
      { lat: 35.6812, lng: 139.7671 },
      { lat: 35.682, lng: 139.76 },
      { lat: 35.684, lng: 139.74 },
      { lat: 35.687, lng: 139.72 },
      { lat: 35.6895, lng: 139.7005 },
    ]);
    // The repeated point is dropped; without a distance in the export, the line's length counts.
    expect(walk!.kind).toBe('walk');
    expect(decodePolyline(walk!.polyline)).toHaveLength(4);
    expect(walk!.distanceMeters).toBeGreaterThan(300);
  });

  it('keeps top-level visits of five minutes or more, named by their type', () => {
    expect(result.visits).toEqual([
      {
        date: '2024-04-30',
        name: 'Aufenthalt',
        lat: 35.6812,
        lng: 139.7671,
        placeId: 'ChIJhotel',
        startAt: '2024-04-30T20:00',
        endAt: '2024-05-01T08:00',
      },
      {
        date: '2024-05-01',
        name: 'Arbeit',
        lat: 35.693,
        lng: 139.697,
        placeId: 'ChIJwork',
        startAt: '2024-05-01T09:05',
        endAt: '2024-05-01T18:00',
      },
    ]);
  });
});

describe('parseTimeline (iOS export)', () => {
  it('reads the bare array with geo: points, string numbers and offsets in minutes', () => {
    const ios = JSON.stringify([
      {
        startTime: '2024-05-01T10:00:00.000+02:00',
        endTime: '2024-05-01T10:20:00.000+02:00',
        activity: {
          start: 'geo:52.520000,13.405000',
          end: 'geo:52.530000,13.405000',
          distanceMeters: '1300.0',
          topCandidate: { type: 'cycling', probability: '0.9' },
        },
      },
      {
        startTime: '2024-05-01T10:00:00.000+02:00',
        endTime: '2024-05-01T11:00:00.000+02:00',
        timelinePath: [{ point: 'geo:52.525000,13.400000', durationMinutesOffsetFromStartTime: '10' }],
      },
      {
        startTime: '2024-05-01T10:20:00.000+02:00',
        endTime: '2024-05-01T12:00:00.000+02:00',
        visit: {
          hierarchyLevel: '0',
          topCandidate: { placeID: 'ChIJberlin', semanticType: 'Searched Address', placeLocation: 'geo:52.530000,13.405000' },
        },
      },
    ]);
    const result = parseTimeline(ios, null)!;
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0]).toMatchObject({ kind: 'bicycle', distanceMeters: 1300, startAt: '2024-05-01T10:00' });
    expect(decodePolyline(result.tracks[0]!.polyline)).toHaveLength(3);
    expect(result.visits).toEqual([
      expect.objectContaining({ name: 'Gesucht', placeId: 'ChIJberlin', lat: 52.53, endAt: '2024-05-01T12:00' }),
    ]);
  });
});

describe('parseTimeline (Takeout month files)', () => {
  it('converts UTC to the trip zone and prefers the road-snapped waypoints', () => {
    const result = parseTimeline(TAKEOUT_MONTH, 'Asia/Tokyo')!;
    expect(result.tracks).toHaveLength(2);
    const [train, other] = result.tracks;
    expect(train).toMatchObject({
      date: '2024-05-01',
      kind: 'train',
      distanceMeters: 6400,
      durationSeconds: 1800,
      startAt: '2024-05-01T08:00',
      endAt: '2024-05-01T08:30',
    });
    expect(decodePolyline(train!.polyline)).toEqual([
      { lat: 35.6812, lng: 139.7671 },
      { lat: 35.685, lng: 139.73 },
      { lat: 35.6895, lng: 139.7005 },
    ]);
    expect(other).toMatchObject({ kind: 'other', startAt: '2024-05-01T10:00' });
    expect(result.visits).toEqual([
      {
        date: '2024-05-01',
        name: 'Meiji-Schrein',
        lat: 35.6763,
        lng: 139.6993,
        placeId: 'ChIJmeiji',
        startAt: '2024-05-01T08:30',
        endAt: '2024-05-01T10:00',
      },
    ]);
  });

  it('keeps UTC without a zone', () => {
    const result = parseTimeline(TAKEOUT_MONTH, null)!;
    expect(result.tracks[0]).toMatchObject({ date: '2024-04-30', startAt: '2024-04-30T23:00' });
  });
});

describe('parseTimeline (other files)', () => {
  it('is null for other JSON and for no JSON', () => {
    expect(parseTimeline('{"locations": []}', null)).toBeNull();
    expect(parseTimeline('[]', null)).toBeNull();
    expect(parseTimeline('not json', null)).toBeNull();
  });
});

describe('readTimeline', () => {
  it('reads every Timeline file and skips the others', async () => {
    const result = await readTimeline(
      [
        { name: '2024_APRIL.json', text: async () => TAKEOUT_MONTH },
        { name: 'Timeline.json', text: async () => PHONE_TIMELINE },
        { name: 'Settings.json', text: async () => '{}' },
        { name: 'notes.txt', text: async () => '' },
      ],
      'Asia/Tokyo',
    );
    expect(result!.tracks).toHaveLength(4);
    expect(result!.visits).toHaveLength(3);
  });

  it('only inflates Timeline entries of a Takeout zip', () => {
    expect(isTimelineCandidate('Takeout/Location History (Timeline)/Semantic Location History/2024/2024_MAY.json')).toBe(true);
    expect(isTimelineCandidate('Takeout/Standortverlauf (Zeitachse)/Semantic Location History/2024/2024_MAI.json')).toBe(true);
    expect(isTimelineCandidate('Takeout/Location History (Timeline)/Records.json')).toBe(false);
    expect(isTimelineCandidate('Takeout/Google Photos/IMG_1.jpg.json')).toBe(false);
    expect(isTimelineCandidate('Timeline.json')).toBe(true);
  });
});

describe('parseTimeline (days start at 4 am)', () => {
  it('gives a ride home after midnight to the evening before', () => {
    const late = {
      semanticSegments: [
        {
          startTime: '2024-05-02T00:30:00.000+09:00',
          endTime: '2024-05-02T00:50:00.000+09:00',
          activity: {
            start: { latLng: '35.66°, 139.70°' },
            end: { latLng: '35.68°, 139.76°' },
            distanceMeters: 5200,
            topCandidate: { type: 'IN_PASSENGER_VEHICLE' },
          },
        },
        {
          startTime: '2024-05-02T04:10:00.000+09:00',
          endTime: '2024-05-02T04:30:00.000+09:00',
          activity: {
            start: { latLng: '35.68°, 139.76°' },
            end: { latLng: '35.69°, 139.70°' },
            distanceMeters: 1500,
            topCandidate: { type: 'WALKING' },
          },
        },
      ],
    };
    const { tracks } = parseTimeline(JSON.stringify(late), null)!;
    expect(tracks.map((t) => [t.date, t.startAt])).toEqual([
      ['2024-05-01', '2024-05-02T00:30'],
      ['2024-05-02', '2024-05-02T04:10'],
    ]);
  });
});
